import { catalog, saveOrder } from "./mix-order.js";
import { AudioFormatError, checkAudioName, inspectAudio } from "../public/admin-audio.js";

/**
 * CloudSound Cloudflare Worker
 * Serves API endpoints and streams R2 audio/artwork with strict free-tier hard lockouts.
 */

const CAP_STORAGE_BYTES = 9_126_805_504; // 8.5 GiB (CF Free: 10 GB-month)
const CAP_CLASS_A_MONTHLY = 700_000;     // CF Free: 1,000,000 / mo
const CAP_CLASS_B_MONTHLY = 7_500_000;   // CF Free: 10,000,000 / mo
const CAP_CLASS_B_DAILY = 70_000;        // Daily burst guardrail
const CAP_WORKER_DAILY = 75_000;         // CF Free: 100,000 / day & D1 100k writes / day
const CAP_DAILY_BYTES_STREAMED = 53_687_091_200; // 50 GiB / day bandwidth guardrail
const MAX_STREAM_CHUNK_BYTES = 4 * 1024 * 1024;  // 4 MiB max per streaming 206 Range chunk
const STREAM_TOKEN_TTL_SECONDS = 6 * 60 * 60;    // 6 hours
const DOWNLOAD_TOKEN_TTL_SECONDS = 15 * 60;      // 15 minutes
const DOWNLOAD_COOLDOWN_SECONDS = 24 * 60 * 60;  // 24 hours per mix per user
const DOWNLOAD_COOKIE_NAME = "cs_dl_id";
const DOWNLOAD_COOKIE_TTL_SECONDS = 365 * 24 * 60 * 60; // 1 year visitor cookie
const MAX_DIRECT_UPLOAD_BYTES = 52_428_800; // 50 MiB direct PUT cap; larger uses R2 MPU
const COOKIE_NAME = "cs_admin";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const QUOTA_CACHE_TTL_MS = 5 * 1000;

const jwksCache = { keys: null, fetchedAt: 0 };
const quotaCache = { value: null, fetchedAt: 0, pending: null };

function invalidateQuotaCache() {
  quotaCache.pending = null;
  quotaCache.value = null;
  quotaCache.fetchedAt = 0;
}

const encoder = new TextEncoder();

function logInfo(event, data = {}) {
  console.log(JSON.stringify({ level: "info", event, ...data }));
}

function logError(event, err, data = {}) {
  console.error(
    JSON.stringify({
      level: "error",
      event,
      error: err instanceof Error ? err.message : String(err),
      ...data,
    })
  );
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function getUtcDates() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const today = `${y}-${m}-${d}`;
  const monthStart = `${y}-${m}-01`;
  const nextUtcMidnight = new Date(Date.UTC(y, now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
  const nextUtcMonthStart = new Date(Date.UTC(y, now.getUTCMonth() + 1, 1)).toISOString();
  return { nowIso: now.toISOString(), today, monthStart, nextUtcMidnight, nextUtcMonthStart };
}

function base64UrlEncode(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256(str) {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(str));
  return new Uint8Array(buf);
}

async function verifyPasscode(input, secret) {
  if (!secret || typeof input !== "string" || input.length === 0) return false;
  const [a, b] = await Promise.all([sha256(input), sha256(secret)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function getHmacKey(secret) {
  const keyBytes = await sha256(`cloudsound-session:${secret}`);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signSessionToken(secret) {
  const payload = {
    sub: "admin",
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    jti: crypto.randomUUID(),
  };
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

async function verifySessionToken(token, secret) {
  if (!token || !secret) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  try {
    const key = await getHmacKey(secret);
    const sigBytes = base64UrlDecode(sigB64);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payloadB64));
    if (!valid) return false;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
    return typeof payload.exp === "number" && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function getCookie(request, name) {
  const raw = request.headers.get("Cookie");
  if (!raw) return null;
  const parts = raw.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function isAccessEnabled(env) {
  return Boolean(env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN);
}

async function getAccessJwks(teamDomain, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && Array.isArray(jwksCache.keys) && now - jwksCache.fetchedAt < JWKS_CACHE_TTL_MS) {
    return jwksCache.keys;
  }
  const base = String(teamDomain || "").replace(/\/+$/, "");
  const res = await fetch(`${base}/cdn-cgi/access/certs`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Access certs: HTTP ${res.status}`);
  }
  const data = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  jwksCache.keys = keys;
  jwksCache.fetchedAt = now;
  return keys;
}

async function verifyAccessJwt(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { ok: false, email: null };

  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, email: null };

  let header;
  let payload;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
  } catch {
    return { ok: false, email: null };
  }

  if (header?.alg !== "RS256" || !header?.kid) {
    return { ok: false, email: null };
  }

  const teamDomain = String(env.ACCESS_TEAM_DOMAIN || "").replace(/\/+$/, "");
  if (payload?.iss !== teamDomain) {
    return { ok: false, email: null };
  }

  const audMatch = Array.isArray(payload?.aud)
    ? payload.aud.includes(env.ACCESS_AUD)
    : payload?.aud === env.ACCESS_AUD;
  if (!audMatch) {
    return { ok: false, email: null };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload?.exp !== "number" || payload.exp <= nowSec) {
    return { ok: false, email: null };
  }
  if (typeof payload?.nbf === "number" && payload.nbf > nowSec + 60) {
    return { ok: false, email: null };
  }

  try {
    let keys = await getAccessJwks(teamDomain, false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      keys = await getAccessJwks(teamDomain, true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return { ok: false, email: null };

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigBytes = base64UrlDecode(parts[2]);
    const signingInput = encoder.encode(`${parts[0]}.${parts[1]}`);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, sigBytes, signingInput);
    if (!valid) return { ok: false, email: null };

    return {
      ok: true,
      email: payload.email || payload.sub || "Zero Trust Admin",
    };
  } catch (err) {
    logError("access_jwt_verify_failed", err);
    return { ok: false, email: null };
  }
}

async function requireAdmin(request, env) {
  if (isAccessEnabled(env)) {
    const verified = await verifyAccessJwt(request, env);
    if (!verified.ok) {
      return {
        error: jsonResponse(
          { error: "Cloudflare Access authentication required", authMode: "access" },
          401
        ),
        authMode: "access",
        email: null,
      };
    }
    return { error: null, authMode: "access", email: verified.email };
  }

  if (!env.ADMIN_PASSCODE) {
    return {
      error: jsonResponse({ error: "ADMIN_PASSCODE secret is not configured", authMode: "passcode" }, 503),
      authMode: "passcode",
      email: null,
    };
  }
  const token = getCookie(request, COOKIE_NAME);
  const ok = await verifySessionToken(token, env.ADMIN_PASSCODE);
  if (!ok) {
    return {
      error: jsonResponse({ error: "Unauthorized", authMode: "passcode" }, 401),
      authMode: "passcode",
      email: null,
    };
  }
  return { error: null, authMode: "passcode", email: "admin" };
}

async function isAdminRequest(request, env) {
  const { error } = await requireAdmin(request, env);
  return error === null;
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function getIpPrefix(ip) {
  if (!ip || ip === "unknown") return "unknown";
  const s = String(ip).trim();
  if (s.includes(".")) {
    const parts = s.split(".");
    if (parts.length === 4) return parts.slice(0, 3).join(".");
  }
  if (s.includes(":")) {
    const hextets = s.split(":").slice(0, 3).map((h) => h.padStart(4, "0"));
    if (hextets.length >= 2) return hextets.join(":");
  }
  return s.slice(0, 16);
}

async function checkRateLimit(limiter, key, retryAfterSec = 60) {
  if (!limiter || typeof limiter.limit !== "function") return null;
  try {
    const { success } = await limiter.limit({ key });
    if (!success) {
      return jsonResponse(
        {
          error: "RATE_LIMITED",
          message: "Too many requests. Please slow down.",
          retryAfter: retryAfterSec,
        },
        429,
        { "Retry-After": String(retryAfterSec) }
      );
    }
  } catch (err) {
    logError("rate_limit_check_failed", err, { key });
  }
  return null;
}

async function getMediaSigningKey(env) {
  const seed = env.MEDIA_SIGNING_SECRET || env.ADMIN_PASSCODE || env.ACCESS_AUD || "cloudsound-default-seed";
  const keyBytes = await sha256(`cloudsound-media-token:${seed}`);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function hmacHex(env, purpose, value) {
  const key = await getMediaSigningKey(env);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`${purpose}:${value}`));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function signDownloadCookieId(env, visitorId) {
  const key = await getMediaSigningKey(env);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`dl-cookie:${visitorId}`));
  return `${visitorId}.${base64UrlEncode(sig)}`;
}

async function verifyDownloadCookieId(env, raw) {
  if (!raw || typeof raw !== "string") return null;
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const visitorId = raw.slice(0, dot);
  const sigB64 = raw.slice(dot + 1);
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(visitorId)) return null;
  try {
    const key = await getMediaSigningKey(env);
    const sigBytes = base64UrlDecode(sigB64);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      encoder.encode(`dl-cookie:${visitorId}`)
    );
    return valid ? visitorId : null;
  } catch {
    return null;
  }
}

function buildDownloadCookieHeader(signedValue) {
  return `${DOWNLOAD_COOKIE_NAME}=${encodeURIComponent(signedValue)}; Max-Age=${DOWNLOAD_COOKIE_TTL_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

async function signMediaToken(env, { mixId, action, ipPrefix, ttlSeconds, jti = null }) {
  const payload = {
    m: mixId,
    a: action,
    p: ipPrefix,
    e: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  if (jti) payload.j = jti;
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const key = await getMediaSigningKey(env);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

async function verifyMediaTokenPayload(env, token, expectedMixId, expectedAction, ipPrefix) {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  try {
    const key = await getMediaSigningKey(env);
    const sigBytes = base64UrlDecode(sigB64);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payloadB64));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload?.m === expectedMixId &&
      payload?.a === expectedAction &&
      payload?.p === ipPrefix &&
      typeof payload?.e === "number" &&
      payload.e > nowSec
    ) {
      return payload;
    }
    return null;
  } catch {
    return null;
  }
}

async function verifyMediaToken(env, token, expectedMixId, expectedAction, ipPrefix) {
  const payload = await verifyMediaTokenPayload(env, token, expectedMixId, expectedAction, ipPrefix);
  return payload !== null;
}

function buildDownloadFilename(row) {
  const ext = guessAudioExt(row.audio_mime, row.audio_key);
  const rawBase = row.artist ? `${row.artist} - ${row.title}` : row.title || "CloudSound Mix";
  const cleanedUtf8 = rawBase.replace(/[\r\n"/\\:*?<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 140) || "CloudSound Mix";
  const cleanedAscii = cleanedUtf8
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/["\\]/g, "")
    .trim() || "cloudsound-mix";
  return {
    filename: `${cleanedUtf8}${ext}`,
    asciiFilename: `${cleanedAscii}${ext}`,
    utf8Filename: `${cleanedUtf8}${ext}`,
  };
}

function buildCookieHeader(value, maxAge) {
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

function recordUsage(env, ctx, { workerReq = 0, classA = 0, classB = 0, bytes = 0 }) {
  if (!workerReq && !classA && !classB && !bytes) return;
  const { today } = getUtcDates();
  ctx.waitUntil(
    env.DB.prepare(
      `INSERT INTO usage_daily (day, worker_requests, r2_class_a, r2_class_b, bytes_streamed)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(day) DO UPDATE SET
         worker_requests = worker_requests + excluded.worker_requests,
         r2_class_a = r2_class_a + excluded.r2_class_a,
         r2_class_b = r2_class_b + excluded.r2_class_b,
         bytes_streamed = bytes_streamed + excluded.bytes_streamed`
    )
      .bind(today, workerReq, classA, classB, bytes)
      .run()
      .catch((err) => logError("record_usage_failed", err))
  );
}

async function getQuotaState(env, { bypassCache = false } = {}) {
  const nowMs = Date.now();
  if (!bypassCache && quotaCache.value && nowMs - quotaCache.fetchedAt < QUOTA_CACHE_TTL_MS) {
    return quotaCache.value;
  }

  // Share only the fully materialised snapshot, never response bodies or D1 handles.
  if (!bypassCache && quotaCache.pending && nowMs - quotaCache.pending.started < QUOTA_CACHE_TTL_MS) {
    return quotaCache.pending.result;
  }
  const pending = { started: nowMs, result: readQuotaState(env) };
  quotaCache.pending = pending;
  try {
    const value = await pending.result;
    // An admin edit or a newer forced refresh can supersede this read.
    if (quotaCache.pending === pending) {
      quotaCache.value = value;
      quotaCache.fetchedAt = nowMs;
    }
    return value;
  } finally {
    if (quotaCache.pending === pending) quotaCache.pending = null;
  }
}

async function readQuotaState(env) {
  const { today, monthStart, nextUtcMidnight, nextUtcMonthStart } = getUtcDates();

  const [dailyRow, monthlyRow, storageRow, pendingRow, settingsRows] = await Promise.all([
    env.DB.prepare(
      "SELECT worker_requests, r2_class_a, r2_class_b, bytes_streamed FROM usage_daily WHERE day = ?1"
    )
      .bind(today)
      .first(),
    env.DB.prepare(
      `SELECT
         COALESCE(SUM(worker_requests), 0) AS worker_requests,
         COALESCE(SUM(r2_class_a), 0) AS r2_class_a,
         COALESCE(SUM(r2_class_b), 0) AS r2_class_b,
         COALESCE(SUM(bytes_streamed), 0) AS bytes_streamed
       FROM usage_daily WHERE day >= ?1`
    )
      .bind(monthStart)
      .first(),
    env.DB.prepare(
      "SELECT COALESCE(SUM(audio_size + artwork_size), 0) AS used_bytes, COUNT(*) AS mix_count FROM mixes"
    ).first(),
    env.DB.prepare(
      "SELECT COALESCE(SUM(expected_bytes), 0) AS pending_bytes FROM pending_uploads WHERE julianday(created_at) >= julianday('now', '-2 hours')"
    ).first(),
    env.DB.prepare(
      "SELECT key, value FROM settings WHERE key IN ('manual_lockout', 'lockout_message', 'downloads_enabled')"
    ).all(),
  ]);

  const settings = {};
  for (const row of settingsRows?.results || []) {
    settings[row.key] = row.value;
  }

  const daily = {
    workerRequests: Number(dailyRow?.worker_requests || 0),
    classA: Number(dailyRow?.r2_class_a || 0),
    classB: Number(dailyRow?.r2_class_b || 0),
    bytesStreamed: Number(dailyRow?.bytes_streamed || 0),
  };

  const monthly = {
    workerRequests: Number(monthlyRow?.worker_requests || 0),
    classA: Number(monthlyRow?.r2_class_a || 0),
    classB: Number(monthlyRow?.r2_class_b || 0),
    bytesStreamed: Number(monthlyRow?.bytes_streamed || 0),
  };

  const storageBytes = Number(storageRow?.used_bytes || 0);
  const pendingBytes = Number(pendingRow?.pending_bytes || 0);
  const totalReservedBytes = storageBytes + pendingBytes;
  const mixCount = Number(storageRow?.mix_count || 0);

  const manualLockout = settings.manual_lockout === "1";
  const lockoutMessage = settings.lockout_message || "";
  const downloadsEnabled = settings.downloads_enabled !== "0";

  let playbackLocked = false;
  let lockReason = null;
  let resetsAt = null;

  if (manualLockout) {
    playbackLocked = true;
    lockReason = "MANUAL_LOCKOUT";
  } else if (daily.workerRequests >= CAP_WORKER_DAILY) {
    playbackLocked = true;
    lockReason = "DAILY_WORKER_LIMIT";
    resetsAt = nextUtcMidnight;
  } else if (daily.classB >= CAP_CLASS_B_DAILY) {
    playbackLocked = true;
    lockReason = "DAILY_CLASS_B_LIMIT";
    resetsAt = nextUtcMidnight;
  } else if (daily.bytesStreamed >= CAP_DAILY_BYTES_STREAMED) {
    playbackLocked = true;
    lockReason = "DAILY_BANDWIDTH_LIMIT";
    resetsAt = nextUtcMidnight;
  } else if (monthly.classB >= CAP_CLASS_B_MONTHLY) {
    playbackLocked = true;
    lockReason = "MONTHLY_CLASS_B_LIMIT";
    resetsAt = nextUtcMonthStart;
  }

  let uploadLocked = false;
  let uploadLockReason = null;
  if (totalReservedBytes >= CAP_STORAGE_BYTES) {
    uploadLocked = true;
    uploadLockReason = "QUOTA_STORAGE_LOCKED";
  } else if (monthly.classA >= CAP_CLASS_A_MONTHLY) {
    uploadLocked = true;
    uploadLockReason = "QUOTA_CLASS_A_LOCKED";
  } else if (daily.workerRequests >= CAP_WORKER_DAILY) {
    uploadLocked = true;
    uploadLockReason = "DAILY_WORKER_LIMIT";
  }

  const state = {
    r2Configured: Boolean(env.MEDIA),
    playbackLocked,
    lockReason,
    lockoutMessage,
    resetsAt,
    downloadsEnabled,
    uploadLocked,
    uploadLockReason,
    manualLockout,
    mixCount,
    storageBytes,
    pendingBytes,
    totalReservedBytes,
    daily,
    monthly,
    caps: {
      storageBytes: CAP_STORAGE_BYTES,
      classAMonthly: CAP_CLASS_A_MONTHLY,
      classBMonthly: CAP_CLASS_B_MONTHLY,
      classBDaily: CAP_CLASS_B_DAILY,
      workerDaily: CAP_WORKER_DAILY,
      dailyBytesStreamed: CAP_DAILY_BYTES_STREAMED,
    },
  };
  return state;
}

function slugify(input) {
  const base = String(input || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || `mix-${Date.now().toString(36)}`;
}

function parseHexColor(val, fallback) {
  if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim().toLowerCase();
  }
  return fallback;
}

function sanitizeTracklist(raw) {
  let list = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const cleaned = [];
  for (const item of list.slice(0, 200)) {
    if (!item || typeof item !== "object") continue;
    const title = String(item.title || "").trim().slice(0, 200);
    const artist = String(item.artist || "").trim().slice(0, 200);
    const time = String(item.time || "").trim().slice(0, 20);
    const secondsNum = Number(item.seconds);
    const seconds = Number.isFinite(secondsNum) && secondsNum >= 0 ? Math.floor(secondsNum) : parseTimestampToSeconds(time);
    if (!title && !artist) continue;
    cleaned.push({
      time: time || formatSecondsToTime(seconds),
      seconds,
      title: title || "Untitled Track",
      artist,
    });
  }
  cleaned.sort((a, b) => a.seconds - b.seconds);
  return cleaned;
}

function parseTimestampToSeconds(str) {
  if (!str) return 0;
  const parts = String(str).trim().split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

function formatSecondsToTime(total) {
  const s = Math.max(0, Math.floor(Number(total) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function artworkVersion(row) {
  return encodeURIComponent(row.artwork_key.split("/").pop());
}

function serializeMix(row, streamToken = null) {
  let tracklist = [];
  try {
    tracklist = JSON.parse(row.tracklist_json || "[]");
  } catch {
    tracklist = [];
  }
  const audioUrl = row.audio_key
    ? streamToken
      ? `/media/audio/${row.id}?t=${encodeURIComponent(streamToken)}`
      : `/media/audio/${row.id}`
    : null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    artist: row.artist || "",
    subtitle: row.subtitle || "",
    description: row.description || "",
    tracklist,
    genre: row.genre || "",
    recordedAt: row.recorded_at || "",
    durationSeconds: Number(row.duration_seconds || 0),
    hasAudio: Boolean(row.audio_key),
    audioMime: row.audio_mime || null,
    audioSize: Number(row.audio_size || 0),
    audioBitrateKbps: row.audio_bitrate_kbps ? Number(row.audio_bitrate_kbps) : null,
    hasArtwork: Boolean(row.artwork_key),
    artworkUrl: row.artwork_key ? `/media/art/${row.id}?v=${artworkVersion(row)}` : null,
    audioUrl,
    artworkSize: Number(row.artwork_size || 0),
    accentColor: row.accent_color || "#2c1518",
    accentSecondary: row.accent_secondary || "#0d0c0e",
    published: Boolean(row.published),
    playCount: Number(row.play_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseRangeHeader(rangeHeader, totalSize, maxChunkBytes = null) {
  if (!rangeHeader) return { type: "full" };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { type: "invalid" };

  const startStr = match[1];
  const endStr = match[2];
  if (startStr === "" && endStr === "") return { type: "invalid" };

  let start;
  let end;
  if (startStr === "") {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return { type: "invalid" };
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr === "" ? totalSize - 1 : Number(endStr);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return { type: "invalid" };
  }
  end = Math.min(end, totalSize - 1);
  if (Number.isFinite(maxChunkBytes) && maxChunkBytes > 0) {
    end = Math.min(end, start + maxChunkBytes - 1, totalSize - 1);
  }
  return { type: "partial", start, end, length: end - start + 1 };
}

function safeExt(name, fallback) {
  const cleaned = String(name || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
  const dot = cleaned.lastIndexOf(".");
  if (dot >= 0 && cleaned.length - dot <= 6) {
    return cleaned.slice(dot);
  }
  return fallback;
}

function guessAudioExt(mime, filename) {
  const fromName = safeExt(filename, "");
  if ([".m4a", ".aac", ".opus", ".ogg", ".flac", ".mp3", ".wav", ".webm"].includes(fromName)) {
    return fromName;
  }
  const m = String(mime || "").toLowerCase();
  if (m.includes("mp4") || m.includes("aac") || m.includes("m4a")) return ".m4a";
  if (m.includes("opus") || m.includes("ogg")) return ".opus";
  if (m.includes("flac")) return ".flac";
  if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
  if (m.includes("wav")) return ".wav";
  return ".m4a";
}

function guessArtExt(mime, filename) {
  const fromName = safeExt(filename, "");
  if ([".jpg", ".jpeg", ".png", ".webp"].includes(fromName)) return fromName;
  const m = String(mime || "").toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("webp")) return ".webp";
  return ".jpg";
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function safeDeleteR2(env, key) {
  if (!env.MEDIA || !key) return;
  try {
    await env.MEDIA.delete(key);
  } catch (err) {
    logError("r2_delete_failed", err, { key });
  }
}

// Inspect the stored bytes before updating D1. The current mix remains playable
// until the replacement has passed validation and the database write succeeds.
async function publishAudio(env, ctx, existing, object, expectedSize, uploadId = null) {
  const { key, size } = object;
  let metadata;
  try {
    if (size !== expectedSize) throw new AudioFormatError("Incomplete upload. Select the original M4A and try again.");
    metadata = await inspectAudio(size, async (offset, length) => {
      const part = await env.MEDIA.get(key, { range: { offset, length } });
      recordUsage(env, ctx, { classB: 1 });
      if (!part) throw new Error("Uploaded audio is unavailable");
      return part.arrayBuffer();
    });
  } catch (err) {
    await safeDeleteR2(env, key);
    if (uploadId) {
      await env.DB.prepare("DELETE FROM pending_uploads WHERE upload_id = ?1").bind(uploadId).run();
      invalidateQuotaCache();
    }
    throw err;
  }

  const update = env.DB.prepare(
    `UPDATE mixes SET audio_key = ?1, audio_mime = 'audio/mp4', audio_size = ?2,
     duration_seconds = ?3, audio_bitrate_kbps = ?4, updated_at = ?5
     WHERE id = ?6 AND audio_key IS ?7`
  ).bind(key, size, metadata.duration, metadata.bitrate, new Date().toISOString(), existing.id, existing.audio_key);
  const statements = [update];
  if (uploadId) statements.push(env.DB.prepare("DELETE FROM pending_uploads WHERE upload_id = ?1").bind(uploadId));
  statements.push(env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(existing.id));
  const results = await env.DB.batch(statements);
  invalidateQuotaCache();
  if (!results[0].meta.changes) {
    await safeDeleteR2(env, key);
    return jsonResponse({ error: "The mix changed during upload. Reload and try again." }, 409);
  }
  if (existing.audio_key && existing.audio_key !== key) await safeDeleteR2(env, existing.audio_key);
  logInfo("audio_uploaded", { id: existing.id, bytes: size });
  return jsonResponse({ mix: serializeMix(results.at(-1).results[0]) });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    try {
      // Static assets fallback for non-API, non-Media routes
      if (!pathname.startsWith("/api/") && !pathname.startsWith("/media/")) {
        return env.ASSETS.fetch(request);
      }

      const ip = getClientIp(request);
      const ipPrefix = getIpPrefix(ip);

      // ---------------------------------------------------------
      // PUBLIC STATUS & CATALOG ENDPOINTS
      // ---------------------------------------------------------
      if (pathname === "/api/status" && method === "GET") {
        const quota = await getQuotaState(env);
        return jsonResponse({
          ok: true,
          r2Configured: quota.r2Configured,
          playbackLocked: quota.playbackLocked,
          lockReason: quota.lockReason,
          lockoutMessage: quota.lockoutMessage,
          resetsAt: quota.resetsAt,
          downloadsEnabled: quota.downloadsEnabled,
          mixCount: quota.mixCount,
        });
      }

      if (pathname === "/api/mixes" && method === "GET") {
        const rl = await checkRateLimit(env.RL_API, `api:${ip}`, 60);
        if (rl) return rl;
        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse(
            {
              error: "QUOTA_LOCKED",
              reason: quota.lockReason,
              lockoutMessage: quota.lockoutMessage,
              resetsAt: quota.resetsAt,
              downloadsEnabled: quota.downloadsEnabled,
              mixes: [],
            },
            503
          );
        }
        recordUsage(env, ctx, { workerReq: 1 });
        const { rows } = await catalog(env.DB);
        const mixes = await Promise.all(
          rows.map(async (row) => {
            const tok = row.audio_key
              ? await signMediaToken(env, {
                  mixId: row.id,
                  action: "stream",
                  ipPrefix,
                  ttlSeconds: STREAM_TOKEN_TTL_SECONDS,
                })
              : null;
            return serializeMix(row, tok);
          })
        );
        return jsonResponse({
          r2Configured: quota.r2Configured,
          downloadsEnabled: quota.downloadsEnabled,
          mixes,
        });
      }

      const mixDetailMatch = /^\/api\/mixes\/([^/]+)$/.exec(pathname);
      if (mixDetailMatch && method === "GET") {
        const rl = await checkRateLimit(env.RL_API, `api:${ip}`, 60);
        if (rl) return rl;
        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse(
            {
              error: "QUOTA_LOCKED",
              reason: quota.lockReason,
              lockoutMessage: quota.lockoutMessage,
              resetsAt: quota.resetsAt,
            },
            503
          );
        }
        recordUsage(env, ctx, { workerReq: 1 });
        const key = decodeURIComponent(mixDetailMatch[1]);
        const row = await env.DB.prepare(
          "SELECT * FROM mixes WHERE published = 1 AND (id = ?1 OR slug = ?1) LIMIT 1"
        )
          .bind(key)
          .first();
        if (!row) return jsonResponse({ error: "Mix not found" }, 404);
        const tok = row.audio_key
          ? await signMediaToken(env, {
              mixId: row.id,
              action: "stream",
              ipPrefix,
              ttlSeconds: STREAM_TOKEN_TTL_SECONDS,
            })
          : null;
        return jsonResponse({
          downloadsEnabled: quota.downloadsEnabled,
          mix: serializeMix(row, tok),
        });
      }

      const playMatch = /^\/api\/mixes\/([^/]+)\/play$/.exec(pathname);
      if (playMatch && method === "POST") {
        const rl = await checkRateLimit(env.RL_API, `api:${ip}`, 60);
        if (rl) return rl;
        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse({ error: "QUOTA_LOCKED", resetsAt: quota.resetsAt }, 503);
        }
        const id = decodeURIComponent(playMatch[1]);
        recordUsage(env, ctx, { workerReq: 1 });
        await env.DB.prepare(
          "UPDATE mixes SET play_count = play_count + 1 WHERE id = ?1 AND published = 1"
        )
          .bind(id)
          .run();
        return jsonResponse({ ok: true });
      }

      const streamTokenMatch = /^\/api\/mixes\/([^/]+)\/stream-token$/.exec(pathname);
      if (streamTokenMatch && method === "POST") {
        const rl = await checkRateLimit(env.RL_API, `api:${ip}`, 60);
        if (rl) return rl;
        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse(
            {
              error: "QUOTA_LOCKED",
              reason: quota.lockReason,
              lockoutMessage: quota.lockoutMessage,
              resetsAt: quota.resetsAt,
            },
            503
          );
        }
        const id = decodeURIComponent(streamTokenMatch[1]);
        const row = await env.DB.prepare(
          "SELECT id, audio_key, published FROM mixes WHERE id = ?1 AND published = 1 LIMIT 1"
        )
          .bind(id)
          .first();
        if (!row || !row.audio_key) {
          return jsonResponse({ error: "Audio not found" }, 404);
        }
        const tok = await signMediaToken(env, {
          mixId: row.id,
          action: "stream",
          ipPrefix,
          ttlSeconds: STREAM_TOKEN_TTL_SECONDS,
        });
        recordUsage(env, ctx, { workerReq: 1 });
        return jsonResponse({
          audioUrl: `/media/audio/${row.id}?t=${encodeURIComponent(tok)}`,
        });
      }

      const downloadTokenMatch = /^\/api\/mixes\/([^/]+)\/download-token$/.exec(pathname);
      if (downloadTokenMatch && method === "POST") {
        const rl = await checkRateLimit(env.RL_DOWNLOAD, `dl:${ip}`, 180);
        if (rl) return rl;
        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse(
            {
              error: "QUOTA_LOCKED",
              reason: quota.lockReason,
              lockoutMessage: quota.lockoutMessage,
              resetsAt: quota.resetsAt,
            },
            503
          );
        }
        if (!quota.downloadsEnabled) {
          return jsonResponse({ error: "DOWNLOADS_DISABLED", message: "Downloads are currently disabled." }, 403);
        }
        const id = decodeURIComponent(downloadTokenMatch[1]);
        const row = await env.DB.prepare(
          "SELECT id, title, artist, audio_key, audio_mime, audio_size, published FROM mixes WHERE id = ?1 AND published = 1 LIMIT 1"
        )
          .bind(id)
          .first();
        if (!row || !row.audio_key) {
          return jsonResponse({ error: "Audio not found" }, 404);
        }

        const rawDlCookie = getCookie(request, DOWNLOAD_COOKIE_NAME);
        let visitorId = await verifyDownloadCookieId(env, rawDlCookie);
        const cookieHeaders = {};
        if (!visitorId) {
          visitorId = crypto.randomUUID();
          const signedCookie = await signDownloadCookieId(env, visitorId);
          cookieHeaders["Set-Cookie"] = buildDownloadCookieHeader(signedCookie);
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const expiresAt = nowSec + DOWNLOAD_COOLDOWN_SECONDS;
        const [cookieHash, ipHash, adminBypass] = await Promise.all([
          hmacHex(env, "dl-cid", visitorId),
          hmacHex(env, "dl-ip", ip),
          isAdminRequest(request, env),
        ]);

        if (!adminBypass) {
          const existingGrant = await env.DB.prepare(
            "SELECT expires_at FROM download_grants WHERE mix_id = ?1 AND expires_at > ?2 AND (cookie_hash = ?3 OR ip_hash = ?4) ORDER BY expires_at DESC LIMIT 1"
          )
            .bind(row.id, nowSec, cookieHash, ipHash)
            .first();

          if (existingGrant) {
            const retryAfter = Math.max(1, Number(existingGrant.expires_at) - nowSec);
            return jsonResponse(
              {
                error: "DOWNLOAD_LIMIT_24H",
                message: "You have already downloaded this mix in the last 24 hours.",
                nextAllowedAt: new Date(Number(existingGrant.expires_at) * 1000).toISOString(),
                retryAfter,
              },
              429,
              {
                "Retry-After": String(retryAfter),
                ...cookieHeaders,
              }
            );
          }
        }

        const jti = crypto.randomUUID();
        await env.DB.prepare(
          "INSERT INTO download_grants (mix_id, cookie_hash, ip_hash, token_jti, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
        )
          .bind(row.id, cookieHash, ipHash, jti, nowSec, expiresAt)
          .run();

        ctx.waitUntil(
          env.DB.prepare("DELETE FROM download_grants WHERE expires_at <= ?1")
            .bind(nowSec)
            .run()
            .catch((err) => logError("prune_download_grants_failed", err))
        );

        const tok = await signMediaToken(env, {
          mixId: row.id,
          action: "download",
          ipPrefix,
          ttlSeconds: DOWNLOAD_TOKEN_TTL_SECONDS,
          jti,
        });
        const { filename } = buildDownloadFilename(row);
        recordUsage(env, ctx, { workerReq: 1 });
        return jsonResponse(
          {
            downloadUrl: `/media/audio/${row.id}?download=1&t=${encodeURIComponent(tok)}`,
            filename,
            audioSize: Number(row.audio_size || 0),
            nextAllowedAt: new Date(expiresAt * 1000).toISOString(),
          },
          200,
          cookieHeaders
        );
      }

      // ---------------------------------------------------------
      // MEDIA STREAMING ENDPOINTS (R2 + HTTP RANGE + HARD LOCKOUT)
      // ---------------------------------------------------------
      const artMediaMatch = /^\/media\/art\/([^/]+)$/.exec(pathname);
      if (artMediaMatch && (method === "GET" || method === "HEAD")) {
        const rl = await checkRateLimit(env.RL_ART, `art:${ip}`, 60);
        if (rl) return rl;
        if (!env.MEDIA) {
          return jsonResponse({ error: "R2_NOT_CONFIGURED" }, 503);
        }
        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse(
            { error: "QUOTA_LOCKED", reason: quota.lockReason, resetsAt: quota.resetsAt },
            503
          );
        }
        const id = decodeURIComponent(artMediaMatch[1]);
        const row = await env.DB.prepare(
          "SELECT id, artwork_key, artwork_mime, artwork_size, updated_at, published FROM mixes WHERE id = ?1 LIMIT 1"
        )
          .bind(id)
          .first();
        if (!row || !row.artwork_key) {
          return new Response("Artwork not found", { status: 404 });
        }
        if (!row.published && !(await isAdminRequest(request, env))) {
          return new Response("Artwork not found", { status: 404 });
        }
        const etag = `"art-${row.id}-${artworkVersion(row)}"`;
        if (request.headers.get("If-None-Match") === etag) {
          recordUsage(env, ctx, { workerReq: 1 });
          return new Response(null, {
            status: 304,
            headers: {
              ETag: etag,
              "Cache-Control": "public, max-age=31536000, immutable",
            },
          });
        }

        if (method === "HEAD") {
          recordUsage(env, ctx, { workerReq: 1 });
          return new Response(null, {
            status: 200,
            headers: {
              "Content-Type": row.artwork_mime || "image/jpeg",
              "Content-Length": String(row.artwork_size || 0),
              ETag: etag,
              "Cache-Control": "public, max-age=31536000, immutable",
            },
          });
        }

        const cacheKey = new Request(`${url.origin}/media/art/${row.id}?v=${artworkVersion(row)}`, {
          method: "GET",
        });
        const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
        if (cache) {
          const cached = await cache.match(cacheKey);
          if (cached) {
            recordUsage(env, ctx, { workerReq: 1 });
            return cached;
          }
        }

        const obj = await env.MEDIA.get(row.artwork_key);
        if (!obj) {
          return new Response("Artwork object missing", { status: 404 });
        }
        recordUsage(env, ctx, {
          workerReq: 1,
          classB: 1,
          bytes: Number(obj.size || row.artwork_size || 0),
        });
        const response = new Response(obj.body, {
          status: 200,
          headers: {
            "Content-Type": row.artwork_mime || obj.httpMetadata?.contentType || "image/jpeg",
            "Content-Length": String(obj.size),
            ETag: etag,
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
        if (cache) {
          ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
        }
        return response;
      }

      const audioMediaMatch = /^\/media\/audio\/([^/]+)$/.exec(pathname);
      if (audioMediaMatch && (method === "GET" || method === "HEAD")) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return jsonResponse({ error: "HOTLINK_FORBIDDEN", message: "Cross-site audio hotlinking is blocked." }, 403);
        }

        const isDownload = url.searchParams.get("download") === "1";
        const rl = isDownload
          ? await checkRateLimit(env.RL_DOWNLOAD, `dl:${ip}`, 180)
          : await checkRateLimit(env.RL_STREAM, `st:${ip}`, 120);
        if (rl) return rl;

        const quota = await getQuotaState(env);
        if (quota.playbackLocked) {
          return jsonResponse(
            {
              error: "QUOTA_LOCKED",
              reason: quota.lockReason,
              lockoutMessage: quota.lockoutMessage,
              resetsAt: quota.resetsAt,
            },
            503
          );
        }
        if (isDownload && !quota.downloadsEnabled) {
          return jsonResponse({ error: "DOWNLOADS_DISABLED", message: "Downloads are currently disabled." }, 403);
        }

        const id = decodeURIComponent(audioMediaMatch[1]);
        const mediaToken = url.searchParams.get("t");
        const expectedAction = isDownload ? "download" : "stream";
        const [tokenPayload, adminReq] = await Promise.all([
          verifyMediaTokenPayload(env, mediaToken, id, expectedAction, ipPrefix),
          isAdminRequest(request, env),
        ]);
        if (!tokenPayload && !adminReq) {
          return jsonResponse({ error: "INVALID_MEDIA_TOKEN", message: "Valid signed media token required." }, 403);
        }
        if (isDownload && !adminReq) {
          const nowSec = Math.floor(Date.now() / 1000);
          const grantOk = tokenPayload?.j
            ? await env.DB.prepare(
                "SELECT 1 AS ok FROM download_grants WHERE mix_id = ?1 AND token_jti = ?2 AND expires_at > ?3 LIMIT 1"
              )
                .bind(id, tokenPayload.j, nowSec)
                .first()
            : null;
          if (!grantOk) {
            return jsonResponse({ error: "INVALID_MEDIA_TOKEN", message: "Valid download grant required." }, 403);
          }
        }

        if (!env.MEDIA) {
          return jsonResponse({ error: "R2_NOT_CONFIGURED" }, 503);
        }

        const row = await env.DB.prepare(
          "SELECT id, title, artist, audio_key, audio_mime, audio_size, updated_at, published FROM mixes WHERE id = ?1 LIMIT 1"
        )
          .bind(id)
          .first();
        if (!row || !row.audio_key || !row.audio_size) {
          return new Response("Audio not found", { status: 404 });
        }
        if (!row.published && !(await isAdminRequest(request, env))) {
          return new Response("Audio not found", { status: 404 });
        }

        const totalSize = Number(row.audio_size);
        const contentType = row.audio_mime || "audio/mp4";
        const etag = `"aud-${row.id}-${row.updated_at}"`;
        const rangeInfo = parseRangeHeader(
          request.headers.get("Range"),
          totalSize,
          isDownload ? null : MAX_STREAM_CHUNK_BYTES
        );
        const cacheControl = isDownload ? "private, no-store" : "private, max-age=3600";
        const extraHeaders = {};
        if (isDownload) {
          const { asciiFilename, utf8Filename } = buildDownloadFilename(row);
          extraHeaders["Content-Disposition"] = `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(utf8Filename)}`;
          extraHeaders["X-Content-Type-Options"] = "nosniff";
        }

        if (rangeInfo.type === "invalid") {
          recordUsage(env, ctx, { workerReq: 1 });
          return new Response("Range Not Satisfiable", {
            status: 416,
            headers: {
              "Content-Range": `bytes */${totalSize}`,
              "Accept-Ranges": "bytes",
            },
          });
        }

        if (method === "HEAD") {
          recordUsage(env, ctx, { workerReq: 1 });
          return new Response(null, {
            status: 200,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(totalSize),
              "Accept-Ranges": "bytes",
              ETag: etag,
              "Cache-Control": cacheControl,
              ...extraHeaders,
            },
          });
        }

        if (rangeInfo.type === "partial") {
          const obj = await env.MEDIA.get(row.audio_key, {
            range: { offset: rangeInfo.start, length: rangeInfo.length },
          });
          if (!obj) return new Response("Audio object missing", { status: 404 });

          recordUsage(env, ctx, {
            workerReq: 1,
            classB: 1,
            bytes: rangeInfo.length,
          });

          return new Response(obj.body, {
            status: 206,
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(rangeInfo.length),
              "Content-Range": `bytes ${rangeInfo.start}-${rangeInfo.end}/${totalSize}`,
              "Accept-Ranges": "bytes",
              ETag: etag,
              "Cache-Control": cacheControl,
              ...extraHeaders,
            },
          });
        }

        const obj = await env.MEDIA.get(row.audio_key);
        if (!obj) return new Response("Audio object missing", { status: 404 });
        recordUsage(env, ctx, {
          workerReq: 1,
          classB: 1,
          bytes: totalSize,
        });

        return new Response(obj.body, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(totalSize),
            "Accept-Ranges": "bytes",
            ETag: etag,
            "Cache-Control": cacheControl,
            ...extraHeaders,
          },
        });
      }

      // ---------------------------------------------------------
      // ADMIN AUTH ENDPOINTS
      // ---------------------------------------------------------
      if (pathname === "/api/admin/login" && method === "POST") {
        if (isAccessEnabled(env)) {
          return jsonResponse(
            {
              error: "Passcode login is disabled while Cloudflare Zero Trust Access is active",
              authMode: "access",
            },
            403
          );
        }
        if (!env.ADMIN_PASSCODE) {
          return jsonResponse({ error: "ADMIN_PASSCODE secret is not configured" }, 503);
        }
        const body = await readJsonBody(request);
        const passcode = body?.passcode;
        const ok = await verifyPasscode(passcode, env.ADMIN_PASSCODE);
        if (!ok) {
          logInfo("admin_login_failed");
          return jsonResponse({ error: "Invalid passcode" }, 401);
        }
        const token = await signSessionToken(env.ADMIN_PASSCODE);
        logInfo("admin_login_success");
        return jsonResponse(
          { ok: true },
          200,
          { "Set-Cookie": buildCookieHeader(token, SESSION_TTL_SECONDS) }
        );
      }

      if (pathname === "/api/admin/logout" && method === "POST") {
        return jsonResponse(
          { ok: true },
          200,
          { "Set-Cookie": buildCookieHeader("", 0) }
        );
      }

      if (pathname === "/api/admin/session" && method === "GET") {
        const auth = await requireAdmin(request, env);
        if (auth.error) return auth.error;
        return jsonResponse({
          authenticated: true,
          authMode: auth.authMode,
          email: auth.email,
        });
      }

      // ---------------------------------------------------------
      // PROTECTED ADMIN ENDPOINTS
      // ---------------------------------------------------------
      if (pathname.startsWith("/api/admin/")) {
        const auth = await requireAdmin(request, env);
        if (auth.error) return auth.error;

        if (pathname === "/api/admin/usage" && method === "GET") {
          const quota = await getQuotaState(env, { bypassCache: true });
          return jsonResponse(quota);
        }

        if (pathname === "/api/admin/lockout" && method === "POST") {
          const body = await readJsonBody(request);
          if (!body) return jsonResponse({ error: "Invalid JSON" }, 400);
          const locked = body.manualLockout ? "1" : "0";
          const msg = String(body.lockoutMessage || "").trim().slice(0, 300);
          const ops = [
            env.DB.prepare(
              "INSERT INTO settings (key, value) VALUES ('manual_lockout', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
              .bind(locked)
              .run(),
            env.DB.prepare(
              "INSERT INTO settings (key, value) VALUES ('lockout_message', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
            )
              .bind(msg)
              .run(),
          ];
          if (typeof body.downloadsEnabled === "boolean") {
            ops.push(
              env.DB.prepare(
                "INSERT INTO settings (key, value) VALUES ('downloads_enabled', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
              )
                .bind(body.downloadsEnabled ? "1" : "0")
                .run()
            );
          }
          await Promise.all(ops);
          invalidateQuotaCache();
          logInfo("admin_lockout_updated", {
            locked: locked === "1",
            downloadsEnabled: typeof body.downloadsEnabled === "boolean" ? body.downloadsEnabled : undefined,
          });
          const quota = await getQuotaState(env, { bypassCache: true });
          return jsonResponse(quota);
        }

        if (pathname === "/api/admin/cleanup-pending" && method === "POST") {
          const stale = await env.DB.prepare(
            "SELECT upload_id, r2_key FROM pending_uploads WHERE julianday(created_at) < julianday('now', '-2 hours')"
          ).all();
          let aborted = 0;
          for (const row of stale.results || []) {
            if (env.MEDIA) {
              try {
                await env.MEDIA.resumeMultipartUpload(row.r2_key, row.upload_id).abort();
              } catch {
                // Upload may already be completed or expired
              }
            }
            aborted++;
          }
          await env.DB.prepare(
            "DELETE FROM pending_uploads WHERE julianday(created_at) < julianday('now', '-2 hours')"
          ).run();
          invalidateQuotaCache();
          return jsonResponse({ ok: true, cleaned: aborted });
        }

        if (pathname === "/api/admin/mixes" && method === "GET") {
          const { rows, manual } = await catalog(env.DB, true);
          return jsonResponse({ mixes: rows.map(row => serializeMix(row)), manual });
        }

        if (pathname === "/api/admin/mix-order" && method === "PUT") {
          const status = await saveOrder(env.DB, await readJsonBody(request));
          if (status === 400) return jsonResponse({ error: "Invalid mix order" }, 400);
          if (status === 409) return jsonResponse({ error: "The catalogue changed. Reloaded the latest order. Please try again." }, 409);
          return jsonResponse({ ok: true });
        }

        if (pathname === "/api/admin/mixes" && method === "POST") {
          const body = await readJsonBody(request);
          if (!body || !String(body.title || "").trim()) {
            return jsonResponse({ error: "Title is required" }, 400);
          }
          const id = crypto.randomUUID().split("-")[0] + "-" + Date.now().toString(36);
          const title = String(body.title).trim().slice(0, 160);
          let slug = slugify(body.slug || title);
          const existingSlug = await env.DB.prepare("SELECT id FROM mixes WHERE slug = ?1 LIMIT 1")
            .bind(slug)
            .first();
          if (existingSlug) {
            slug = `${slug}-${id.slice(0, 4)}`;
          }

          const now = new Date().toISOString();
          const tracklist = sanitizeTracklist(body.tracklist || []);
          const duration = Number(body.durationSeconds);

          await env.DB.prepare(
            `INSERT INTO mixes (
              id, slug, title, artist, subtitle, description, tracklist_json,
              genre, recorded_at, duration_seconds, accent_color, accent_secondary,
              published, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`
          )
            .bind(
              id,
              slug,
              title,
              String(body.artist || "").trim().slice(0, 120),
              String(body.subtitle || "").trim().slice(0, 160),
              String(body.description || "").trim().slice(0, 10000),
              JSON.stringify(tracklist),
              String(body.genre || "").trim().slice(0, 80),
              String(body.recordedAt || "").trim().slice(0, 40),
              Number.isFinite(duration) && duration >= 0 ? duration : 0,
              parseHexColor(body.accentColor, "#2c1518"),
              parseHexColor(body.accentSecondary, "#0d0c0e"),
              body.published === false ? 0 : 1,
              now,
              now
            )
            .run();

          const created = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          invalidateQuotaCache();
          logInfo("mix_created", { id, slug });
          return jsonResponse({ mix: serializeMix(created) }, 201);
        }

        const adminMixMatch = /^\/api\/admin\/mixes\/([^/]+)$/.exec(pathname);
        if (adminMixMatch && method === "PATCH") {
          const id = decodeURIComponent(adminMixMatch[1]);
          const existing = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          if (!existing) return jsonResponse({ error: "Mix not found" }, 404);

          const body = await readJsonBody(request);
          if (!body) return jsonResponse({ error: "Invalid JSON" }, 400);

          const title = body.title !== undefined ? String(body.title).trim().slice(0, 160) : existing.title;
          if (!title) return jsonResponse({ error: "Title cannot be empty" }, 400);

          let slug = existing.slug;
          if (body.slug !== undefined && String(body.slug).trim()) {
            const candidate = slugify(body.slug);
            const conflict = await env.DB.prepare(
              "SELECT id FROM mixes WHERE slug = ?1 AND id != ?2 LIMIT 1"
            )
              .bind(candidate, id)
              .first();
            slug = conflict ? `${candidate}-${id.slice(0, 4)}` : candidate;
          }

          const tracklistJson =
            body.tracklist !== undefined
              ? JSON.stringify(sanitizeTracklist(body.tracklist))
              : existing.tracklist_json;

          const durationSeconds =
            body.durationSeconds !== undefined && Number.isFinite(Number(body.durationSeconds))
              ? Math.max(0, Number(body.durationSeconds))
              : existing.duration_seconds;

          const now = new Date().toISOString();
          await env.DB.prepare(
            `UPDATE mixes SET
              slug = ?1, title = ?2, artist = ?3, subtitle = ?4, description = ?5,
              tracklist_json = ?6, genre = ?7, recorded_at = ?8, duration_seconds = ?9,
              accent_color = ?10, accent_secondary = ?11, published = ?12, updated_at = ?13
             WHERE id = ?14`
          )
            .bind(
              slug,
              title,
              body.artist !== undefined ? String(body.artist).trim().slice(0, 120) : existing.artist,
              body.subtitle !== undefined ? String(body.subtitle).trim().slice(0, 160) : existing.subtitle,
              body.description !== undefined ? String(body.description).trim().slice(0, 10000) : existing.description,
              tracklistJson,
              body.genre !== undefined ? String(body.genre).trim().slice(0, 80) : existing.genre,
              body.recordedAt !== undefined ? String(body.recordedAt).trim().slice(0, 40) : existing.recorded_at,
              durationSeconds,
              body.accentColor !== undefined ? parseHexColor(body.accentColor, existing.accent_color) : existing.accent_color,
              body.accentSecondary !== undefined ? parseHexColor(body.accentSecondary, existing.accent_secondary) : existing.accent_secondary,
              body.published !== undefined ? (body.published ? 1 : 0) : existing.published,
              now,
              id
            )
            .run();

          const updated = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          invalidateQuotaCache();
          logInfo("mix_updated", { id });
          return jsonResponse({ mix: serializeMix(updated) });
        }

        if (adminMixMatch && method === "DELETE") {
          const id = decodeURIComponent(adminMixMatch[1]);
          const existing = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          if (!existing) return jsonResponse({ error: "Mix not found" }, 404);

          await Promise.all([
            safeDeleteR2(env, existing.audio_key),
            safeDeleteR2(env, existing.artwork_key),
            env.DB.prepare("DELETE FROM pending_uploads WHERE mix_id = ?1").bind(id).run(),
            env.DB.prepare("DELETE FROM download_grants WHERE mix_id = ?1").bind(id).run(),
            env.DB.prepare("DELETE FROM mixes WHERE id = ?1").bind(id).run(),
          ]);
          invalidateQuotaCache();
          logInfo("mix_deleted", { id });
          return jsonResponse({ ok: true });
        }

        // Artwork direct upload
        const artPutMatch = /^\/api\/admin\/mixes\/([^/]+)\/artwork$/.exec(pathname);
        if (artPutMatch && method === "PUT") {
          if (!env.MEDIA) {
            return jsonResponse({ error: "R2_NOT_CONFIGURED", message: "Enable R2 in Cloudflare Dashboard and attach MEDIA bucket." }, 503);
          }
          const id = decodeURIComponent(artPutMatch[1]);
          const existing = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          if (!existing) return jsonResponse({ error: "Mix not found" }, 404);

          const contentLength = Number(request.headers.get("Content-Length") || 0);
          if (!request.body || contentLength <= 0 || contentLength > 15 * 1024 * 1024) {
            return jsonResponse({ error: "Artwork must be between 1 byte and 15 MiB" }, 400);
          }

          const quota = await getQuotaState(env, { bypassCache: true });
          if (quota.monthly.classA >= CAP_CLASS_A_MONTHLY) {
            return jsonResponse({ error: "QUOTA_CLASS_A_LOCKED" }, 429);
          }
          if (quota.totalReservedBytes - Number(existing.artwork_size || 0) + contentLength > CAP_STORAGE_BYTES) {
            return jsonResponse({ error: "QUOTA_STORAGE_LOCKED" }, 507);
          }

          const mime = request.headers.get("Content-Type") || "image/jpeg";
          const filename = request.headers.get("X-File-Name") || "";
          const ext = guessArtExt(mime, filename);
          const key = `art/${id}-${Date.now()}${ext}`;

          await env.MEDIA.put(key, request.body, {
            httpMetadata: { contentType: mime },
          });
          recordUsage(env, ctx, { workerReq: 1, classA: 1 });

          if (existing.artwork_key && existing.artwork_key !== key) {
            await safeDeleteR2(env, existing.artwork_key);
          }

          const now = new Date().toISOString();
          await env.DB.prepare(
            "UPDATE mixes SET artwork_key = ?1, artwork_mime = ?2, artwork_size = ?3, updated_at = ?4 WHERE id = ?5"
          )
            .bind(key, mime, contentLength, now, id)
            .run();

          const updated = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          invalidateQuotaCache();
          logInfo("artwork_uploaded", { id, key, bytes: contentLength });
          return jsonResponse({ mix: serializeMix(updated) });
        }

        // Direct audio upload (<= 50 MiB)
        const audioPutMatch = /^\/api\/admin\/mixes\/([^/]+)\/audio$/.exec(pathname);
        if (audioPutMatch && method === "PUT") {
          if (!env.MEDIA) {
            return jsonResponse({ error: "R2_NOT_CONFIGURED", message: "Enable R2 in Cloudflare Dashboard and attach MEDIA bucket." }, 503);
          }
          const id = decodeURIComponent(audioPutMatch[1]);
          const existing = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          if (!existing) return jsonResponse({ error: "Mix not found" }, 404);

          const contentLength = Number(request.headers.get("Content-Length") || 0);
          if (!request.body || contentLength <= 0 || contentLength > MAX_DIRECT_UPLOAD_BYTES) {
            return jsonResponse({ error: "Direct audio upload must be 1 byte to 50 MiB; use multipart upload for larger files" }, 400);
          }

          const quota = await getQuotaState(env, { bypassCache: true });
          if (quota.monthly.classA >= CAP_CLASS_A_MONTHLY) {
            return jsonResponse({ error: "QUOTA_CLASS_A_LOCKED" }, 429);
          }
          if (quota.totalReservedBytes - Number(existing.audio_size || 0) + contentLength > CAP_STORAGE_BYTES) {
            return jsonResponse({ error: "QUOTA_STORAGE_LOCKED" }, 507);
          }

          checkAudioName(request.headers.get("X-File-Name"));
          const key = `audio/${id}-${crypto.randomUUID()}.m4a`;
          const object = await env.MEDIA.put(key, request.body, {
            httpMetadata: { contentType: "audio/mp4" },
          });
          recordUsage(env, ctx, { workerReq: 1, classA: 1 });
          return await publishAudio(env, ctx, existing, object, contentLength);
        }

        // Multipart audio upload: START
        const mpuStartMatch = /^\/api\/admin\/mixes\/([^/]+)\/audio\/mpu\/start$/.exec(pathname);
        if (mpuStartMatch && method === "POST") {
          if (!env.MEDIA) {
            return jsonResponse({ error: "R2_NOT_CONFIGURED", message: "Enable R2 in Cloudflare Dashboard and attach MEDIA bucket." }, 503);
          }
          const id = decodeURIComponent(mpuStartMatch[1]);
          const existing = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          if (!existing) return jsonResponse({ error: "Mix not found" }, 404);

          const body = await readJsonBody(request);
          const totalSize = Number(body?.totalSize || 0);
          if (!Number.isFinite(totalSize) || totalSize <= 0) {
            return jsonResponse({ error: "totalSize must be positive" }, 400);
          }

          const quota = await getQuotaState(env, { bypassCache: true });
          if (quota.monthly.classA >= CAP_CLASS_A_MONTHLY) {
            return jsonResponse({ error: "QUOTA_CLASS_A_LOCKED" }, 429);
          }
          if (quota.totalReservedBytes - Number(existing.audio_size || 0) + totalSize > CAP_STORAGE_BYTES) {
            return jsonResponse({ error: "QUOTA_STORAGE_LOCKED" }, 507);
          }

          checkAudioName(body?.filename);
          const key = `audio/${id}-${crypto.randomUUID()}.m4a`;
          const mpu = await env.MEDIA.createMultipartUpload(key, {
            httpMetadata: { contentType: "audio/mp4" },
          });

          await env.DB.prepare(
            "INSERT INTO pending_uploads (upload_id, mix_id, r2_key, expected_bytes, created_at) VALUES (?1, ?2, ?3, ?4, ?5)"
          )
            .bind(mpu.uploadId, id, key, totalSize, new Date().toISOString())
            .run();

          invalidateQuotaCache();
          recordUsage(env, ctx, { workerReq: 1, classA: 1 });
          logInfo("audio_mpu_started", { id, key, uploadId: mpu.uploadId, totalSize });
          return jsonResponse({ uploadId: mpu.uploadId, key });
        }

        // Multipart audio upload: UPLOAD PART
        const mpuPartMatch = /^\/api\/admin\/mixes\/([^/]+)\/audio\/mpu\/part$/.exec(pathname);
        if (mpuPartMatch && method === "PUT") {
          if (!env.MEDIA) {
            return jsonResponse({ error: "R2_NOT_CONFIGURED" }, 503);
          }
          const uploadId = url.searchParams.get("uploadId");
          const key = url.searchParams.get("key");
          const partNumber = Number(url.searchParams.get("partNumber"));
          if (!uploadId || !key || !Number.isInteger(partNumber) || partNumber < 1 || !request.body) {
            return jsonResponse({ error: "Missing uploadId, key, partNumber, or body" }, 400);
          }

          const quota = await getQuotaState(env);
          if (quota.monthly.classA >= CAP_CLASS_A_MONTHLY) {
            return jsonResponse({ error: "QUOTA_CLASS_A_LOCKED" }, 429);
          }

          const mpu = env.MEDIA.resumeMultipartUpload(key, uploadId);
          const uploadedPart = await mpu.uploadPart(partNumber, request.body);
          recordUsage(env, ctx, { workerReq: 1, classA: 1 });
          return jsonResponse({ partNumber: uploadedPart.partNumber, etag: uploadedPart.etag });
        }

        // Multipart audio upload: COMPLETE
        const mpuCompleteMatch = /^\/api\/admin\/mixes\/([^/]+)\/audio\/mpu\/complete$/.exec(pathname);
        if (mpuCompleteMatch && method === "POST") {
          if (!env.MEDIA) {
            return jsonResponse({ error: "R2_NOT_CONFIGURED" }, 503);
          }
          const id = decodeURIComponent(mpuCompleteMatch[1]);
          const existing = await env.DB.prepare("SELECT * FROM mixes WHERE id = ?1").bind(id).first();
          if (!existing) return jsonResponse({ error: "Mix not found" }, 404);

          const body = await readJsonBody(request);
          const { uploadId, key, parts } = body || {};
          if (!uploadId || !key || !Array.isArray(parts) || parts.length === 0) {
            return jsonResponse({ error: "uploadId, key, and parts are required" }, 400);
          }

          const pending = await env.DB.prepare(
            "SELECT expected_bytes FROM pending_uploads WHERE upload_id = ?1 AND mix_id = ?2 AND r2_key = ?3"
          ).bind(uploadId, id, key).first();
          if (!pending) return jsonResponse({ error: "Upload expired. Select the file again." }, 409);
          checkAudioName(key);
          const object = await env.MEDIA.resumeMultipartUpload(key, uploadId).complete(parts);
          recordUsage(env, ctx, { workerReq: 1, classA: 1 });
          return await publishAudio(env, ctx, existing, object, pending.expected_bytes, uploadId);
        }

        // Multipart audio upload: ABORT
        const mpuAbortMatch = /^\/api\/admin\/mixes\/([^/]+)\/audio\/mpu\/abort$/.exec(pathname);
        if (mpuAbortMatch && method === "DELETE") {
          const uploadId = url.searchParams.get("uploadId");
          const key = url.searchParams.get("key");
          if (env.MEDIA && uploadId && key) {
            try {
              await env.MEDIA.resumeMultipartUpload(key, uploadId).abort();
            } catch {
              // ignore if already aborted
            }
          }
          if (uploadId) {
            await env.DB.prepare("DELETE FROM pending_uploads WHERE upload_id = ?1").bind(uploadId).run();
            invalidateQuotaCache();
          }
          return jsonResponse({ ok: true });
        }
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      if (err instanceof AudioFormatError) {
        return jsonResponse({ error: "UNSUPPORTED_AUDIO", message: err.message }, 415);
      }
      logError("unhandled_request_error", err, { pathname, method });
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  },
};
