import { checkAudioName, inspectAudio } from "./admin-audio.js";

/* CloudSound Studio Admin */

const state = {
  mixes: [],
  manual: [],
  savingOrder: false,
  editingId: null,
  tracklist: [],
  r2Configured: false,
  activeUploadAbort: null,
  authMode: "passcode",
  adminEmail: null,
};

const el = {
  bootView: document.getElementById("bootView"),
  accessExpiredView: document.getElementById("accessExpiredView"),
  loginView: document.getElementById("loginView"),
  loginForm: document.getElementById("loginForm"),
  passcodeInput: document.getElementById("passcodeInput"),
  loginError: document.getElementById("loginError"),
  studioView: document.getElementById("studioView"),
  accessUserBadge: document.getElementById("accessUserBadge"),
  adminThemeBtn: document.getElementById("adminThemeBtn"),
  themeColorMeta: document.getElementById("themeColorMeta"),
  logoutBtn: document.getElementById("logoutBtn"),
  r2PendingBanner: document.getElementById("r2PendingBanner"),
  qStorageVal: document.getElementById("qStorageVal"),
  qStorageBar: document.getElementById("qStorageBar"),
  qClassBMonthVal: document.getElementById("qClassBMonthVal"),
  qClassBMonthBar: document.getElementById("qClassBMonthBar"),
  qClassAMonthVal: document.getElementById("qClassAMonthVal"),
  qClassAMonthBar: document.getElementById("qClassAMonthBar"),
  qWorkerDayVal: document.getElementById("qWorkerDayVal"),
  qWorkerDayBar: document.getElementById("qWorkerDayBar"),
  qBandwidthDayVal: document.getElementById("qBandwidthDayVal"),
  qBandwidthDayBar: document.getElementById("qBandwidthDayBar"),
  manualLockoutToggle: document.getElementById("manualLockoutToggle"),
  downloadsEnabledToggle: document.getElementById("downloadsEnabledToggle"),
  lockoutMessageInput: document.getElementById("lockoutMessageInput"),
  saveLockoutBtn: document.getElementById("saveLockoutBtn"),
  cleanupPendingBtn: document.getElementById("cleanupPendingBtn"),
  refreshUsageBtn: document.getElementById("refreshUsageBtn"),
  orderStatus: document.getElementById("orderStatus"),
  autoOrder: document.getElementById("autoOrderBtn"),
  mixList: document.getElementById("mixList"),
  newMixBtn: document.getElementById("newMixBtn"),
  editorHeading: document.getElementById("editorHeading"),
  editorSubheading: document.getElementById("editorSubheading"),
  openInPlayerLink: document.getElementById("openInPlayerLink"),
  deleteMixBtn: document.getElementById("deleteMixBtn"),
  previewCard: document.getElementById("previewCard"),
  previewArtImg: document.getElementById("previewArtImg"),
  previewArtPh: document.getElementById("previewArtPh"),
  previewTitle: document.getElementById("previewTitle"),
  previewArtist: document.getElementById("previewArtist"),
  previewSub: document.getElementById("previewSub"),
  accentColorInput: document.getElementById("accentColorInput"),
  accentSecondaryInput: document.getElementById("accentSecondaryInput"),
  artDropzone: document.getElementById("artDropzone"),
  artFileInput: document.getElementById("artFileInput"),
  artStatusText: document.getElementById("artStatusText"),
  audioDropzone: document.getElementById("audioDropzone"),
  audioFileInput: document.getElementById("audioFileInput"),
  audioError: document.getElementById("audioError"),
  audioStatusText: document.getElementById("audioStatusText"),
  audioUploadProgress: document.getElementById("audioUploadProgress"),
  audioUploadLabel: document.getElementById("audioUploadLabel"),
  audioUploadBar: document.getElementById("audioUploadBar"),
  abortUploadBtn: document.getElementById("abortUploadBtn"),
  mixForm: document.getElementById("mixForm"),
  fTitle: document.getElementById("fTitle"),
  fArtist: document.getElementById("fArtist"),
  fSubtitle: document.getElementById("fSubtitle"),
  fSlug: document.getElementById("fSlug"),
  fGenre: document.getElementById("fGenre"),
  fRecordedAt: document.getElementById("fRecordedAt"),
  fDescription: document.getElementById("fDescription"),
  fDuration: document.getElementById("fDuration"),
  fPublished: document.getElementById("fPublished"),
  addTrackRowBtn: document.getElementById("addTrackRowBtn"),
  trackRowsContainer: document.getElementById("trackRowsContainer"),
  bulkTrackInput: document.getElementById("bulkTrackInput"),
  parseBulkBtn: document.getElementById("parseBulkBtn"),
  saveMixBtn: document.getElementById("saveMixBtn"),
  toast: document.getElementById("toast"),
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.add("hidden"), 2800);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function parseTimestamp(str) {
  const parts = String(str || "").trim().split(":").map((n) => Number(n));
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

function setProgressBar(barEl, ratio) {
  const pct = Math.min(100, Math.max(0, ratio * 100));
  barEl.style.width = `${pct}%`;
  barEl.classList.remove("warn", "crit");
  if (pct >= 85) barEl.classList.add("crit");
  else if (pct >= 65) barEl.classList.add("warn");
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function checkSession() {
  try {
    const res = await fetch("/api/admin/session", {
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.authenticated) {
      state.authMode = data.authMode || "passcode";
      state.adminEmail = data.email || null;
      enterStudio();
      return;
    }
    el.bootView.classList.add("hidden");
    el.studioView.classList.add("hidden");
    if (data.authMode === "access" || res.redirected || res.status === 403) {
      state.authMode = "access";
      el.accessExpiredView.classList.remove("hidden");
      el.loginView.classList.add("hidden");
    } else {
      state.authMode = "passcode";
      el.loginView.classList.remove("hidden");
      el.accessExpiredView.classList.add("hidden");
    }
  } catch {
    el.bootView.classList.add("hidden");
    el.studioView.classList.add("hidden");
    el.accessExpiredView.classList.remove("hidden");
  }
}

async function enterStudio() {
  el.bootView.classList.add("hidden");
  el.loginView.classList.add("hidden");
  el.accessExpiredView.classList.add("hidden");
  el.studioView.classList.remove("hidden");
  if (state.authMode === "access" && state.adminEmail) {
    el.accessUserBadge.textContent = `Zero Trust · ${state.adminEmail}`;
    el.accessUserBadge.classList.remove("hidden");
  } else {
    el.accessUserBadge.classList.add("hidden");
  }
  await Promise.all([loadUsage(), loadMixes()]);
  resetEditor();
}

async function loadUsage() {
  const q = await apiJson("/api/admin/usage");
  state.r2Configured = Boolean(q.r2Configured);
  el.r2PendingBanner.classList.toggle("hidden", state.r2Configured);

  el.qStorageVal.textContent = `${formatBytes(q.totalReservedBytes)} / ${formatBytes(q.caps.storageBytes)}`;
  setProgressBar(el.qStorageBar, q.totalReservedBytes / q.caps.storageBytes);

  el.qClassBMonthVal.textContent = `${q.monthly.classB.toLocaleString()} / ${q.caps.classBMonthly.toLocaleString()}`;
  setProgressBar(el.qClassBMonthBar, q.monthly.classB / q.caps.classBMonthly);

  el.qClassAMonthVal.textContent = `${q.monthly.classA.toLocaleString()} / ${q.caps.classAMonthly.toLocaleString()}`;
  setProgressBar(el.qClassAMonthBar, q.monthly.classA / q.caps.classAMonthly);

  el.qWorkerDayVal.textContent = `${q.daily.workerRequests.toLocaleString()} / ${q.caps.workerDaily.toLocaleString()}`;
  setProgressBar(el.qWorkerDayBar, q.daily.workerRequests / q.caps.workerDaily);

  const bwCap = q.caps.dailyBytesStreamed || 53687091200;
  el.qBandwidthDayVal.textContent = `${formatBytes(q.daily.bytesStreamed)} / ${formatBytes(bwCap)}`;
  setProgressBar(el.qBandwidthDayBar, q.daily.bytesStreamed / bwCap);

  el.manualLockoutToggle.checked = Boolean(q.manualLockout);
  el.downloadsEnabledToggle.checked = q.downloadsEnabled !== false;
  el.lockoutMessageInput.value = q.lockoutMessage || "";
}

async function loadMixes() {
  const data = await apiJson("/api/admin/mixes");
  state.mixes = data.mixes || [];
  state.manual = data.manual || [];
  renderMixList();
}

async function changeOrder(from, to, focusClass) {
  if (state.savingOrder || from === to && from !== null) return;
  const reset = from === null;
  const ids = reset ? [] : state.mixes.map(m => m.id);
  if (!reset) ids.splice(to, 0, ids.splice(from, 1)[0]);
  state.savingOrder = true;
  el.orderStatus.textContent = "Saving order…";
  el.autoOrder.disabled = true;
  el.mixList.querySelectorAll(".move-mix button").forEach(b => b.disabled = true);
  try {
    await apiJson("/api/admin/mix-order", {
      method: "PUT", body: JSON.stringify({ids, previous: state.manual})
    });
    if (reset) {
      await loadMixes();
    } else {
      state.manual = ids;
      state.mixes.splice(to, 0, state.mixes.splice(from, 1)[0]);
      renderMixList();
      if (focusClass) {
        const row = el.mixList.children[to];
        (row.querySelector(focusClass + ":enabled") || row.querySelector(".move-mix button:enabled"))?.focus();
      }
    }
  } catch (err) {
    try { await loadMixes(); } catch { renderMixList(); }
    el.orderStatus.textContent = err.message;
  } finally {
    state.savingOrder = false;
    el.autoOrder.disabled = false;
  }
}

el.autoOrder.addEventListener("click", () => changeOrder(null, null));

function renderMixList() {
  el.autoOrder.classList.toggle("hidden", !state.manual.length);
  el.orderStatus.textContent = state.manual.length
    ? "Custom playback order. Changes save automatically."
    : "Number order (001, 002, 003). Drag a handle or use the arrows to change playback order.";
  el.mixList.innerHTML = "";
  if (!state.mixes.length) {
    el.mixList.innerHTML = `<div class="muted" style="padding:12px 0;">No mixes yet. Create your first mix below!</div>`;
    return;
  }

  state.mixes.forEach((mix, index) => {
    const row = document.createElement("div");
    row.className = "mix-list-item";
    const statusBadge = mix.published
      ? `<span class="badge">Published</span>`
      : `<span class="badge draft">Draft</span>`;

    const mediaSummary = [
      mix.hasAudio ? `Audio ${formatBytes(mix.audioSize)}` : "No audio",
      mix.hasArtwork ? "Artwork OK" : "No art",
      `${(mix.tracklist || []).length} tracks`,
      `${mix.playCount || 0} plays`,
    ].join(" · ");

    row.innerHTML = `
      <span class="mix-drag" draggable="true" aria-hidden="true" title="Drag to reorder">⠿</span>
      ${mix.artworkUrl ? `<img src="${mix.artworkUrl}" alt="" />` : `<div class="mix-list-ph"></div>`}
      <div class="mix-list-info">
        <div class="mix-list-title">${escapeHtml(mix.title)}${statusBadge}</div>
        <div class="mix-list-sub">${escapeHtml(mix.artist || "DJ Mix")} · ${mediaSummary}</div>
      </div>
      <div class="move-mix">
        <button class="btn btn-secondary up" type="button" aria-label="Move ${escapeHtml(mix.title)} up" ${index === 0 ? "disabled" : ""}>↑</button>
        <button class="btn btn-secondary down" type="button" aria-label="Move ${escapeHtml(mix.title)} down" ${index === state.mixes.length - 1 ? "disabled" : ""}>↓</button>
      </div>
      <div style="display:flex;gap:8px;">
        <a href="/?mix=${encodeURIComponent(mix.slug)}" target="_blank" class="btn btn-secondary btn-sm">Play</a>
        <button type="button" class="btn btn-primary btn-sm edit-btn">Edit</button>
      </div>
    `;
    row.querySelector(".up").onclick = () => changeOrder(index, index-1, ".up");
    row.querySelector(".down").onclick = () => changeOrder(index, index+1, ".down");
    const mime = "application/x-cloudsound-mix";
    row.querySelector(".mix-drag").ondragstart = event => {
      if (state.savingOrder) return event.preventDefault();
      event.dataTransfer.setData(mime, mix.id);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setDragImage(row, 16, 16);
    };
    row.ondragover = event => {
      if (!event.dataTransfer.types.includes(mime)) return;
      event.preventDefault();
      row.classList.add("drop-target");
    };
    row.ondragleave = () => row.classList.remove("drop-target");
    row.ondrop = event => {
      const from = state.mixes.findIndex(m => m.id === event.dataTransfer.getData(mime));
      if (from < 0) return;
      event.preventDefault();
      row.classList.remove("drop-target");
      changeOrder(from, index);
    };
    row.querySelector(".edit-btn").addEventListener("click", () => loadMixIntoEditor(mix));
    el.mixList.appendChild(row);
  });
}

function updateLivePreview() {
  el.previewTitle.textContent = el.fTitle.value.trim() || "Untitled Mix";
  el.previewArtist.textContent = el.fArtist.value.trim() || "DJ / Artist";
  el.previewSub.textContent = el.fSubtitle.value.trim() || el.fGenre.value.trim() || "CloudSound Mix";
  el.previewCard.style.background = `linear-gradient(135deg, ${el.accentColorInput.value}, ${el.accentSecondaryInput.value})`;
}

function resetEditor() {
  el.audioError.textContent = "";
  state.editingId = null;
  state.tracklist = [];
  el.editorHeading.textContent = "Create New Mix";
  el.editorSubheading.textContent = "Save metadata first, then drop artwork and audio files.";
  el.openInPlayerLink.classList.add("hidden");
  el.deleteMixBtn.classList.add("hidden");

  el.fTitle.value = "";
  el.fArtist.value = "";
  el.fSubtitle.value = "";
  el.fSlug.value = "";
  el.fGenre.value = "";
  el.fRecordedAt.value = "";
  el.fDescription.value = "";
  el.fDuration.value = "0";
  el.fPublished.checked = true;
  el.accentColorInput.value = "#2c1518";
  el.accentSecondaryInput.value = "#0d0c0e";

  el.previewArtImg.classList.add("hidden");
  el.previewArtPh.classList.remove("hidden");
  el.artStatusText.textContent = "Drop JPG/PNG/WebP or click to select (auto-resized to 1400px & extracts glow colors)";
  el.audioStatusText.textContent = "Drop a fast-start AAC-LC .m4a file or click to select";
  renderTracklistRows();
  updateLivePreview();
}

function loadMixIntoEditor(mix) {
  el.audioError.textContent = "";
  state.editingId = mix.id;
  state.tracklist = (mix.tracklist || []).map((t) => ({ ...t }));

  el.editorHeading.textContent = `Editing: ${mix.title}`;
  el.editorSubheading.textContent = `Mix ID: ${mix.id}`;
  el.openInPlayerLink.href = `/?mix=${encodeURIComponent(mix.slug)}`;
  el.openInPlayerLink.classList.remove("hidden");
  el.deleteMixBtn.classList.remove("hidden");

  el.fTitle.value = mix.title || "";
  el.fArtist.value = mix.artist || "";
  el.fSubtitle.value = mix.subtitle || "";
  el.fSlug.value = mix.slug || "";
  el.fGenre.value = mix.genre || "";
  el.fRecordedAt.value = mix.recordedAt || "";
  el.fDescription.value = mix.description || "";
  el.fDuration.value = String(Math.round(mix.durationSeconds || 0));
  el.fPublished.checked = Boolean(mix.published);
  el.accentColorInput.value = mix.accentColor || "#2c1518";
  el.accentSecondaryInput.value = mix.accentSecondary || "#0d0c0e";

  if (mix.artworkUrl) {
    el.previewArtImg.src = mix.artworkUrl;
    el.previewArtImg.classList.remove("hidden");
    el.previewArtPh.classList.add("hidden");
    el.artStatusText.textContent = `Artwork uploaded (${formatBytes(mix.artworkSize)}). Drop a new image to replace.`;
  } else {
    el.previewArtImg.classList.add("hidden");
    el.previewArtPh.classList.remove("hidden");
    el.artStatusText.textContent = "No artwork yet. Drop JPG/PNG/WebP or click to upload.";
  }

  if (mix.hasAudio) {
    el.audioStatusText.textContent = `Audio uploaded (${formatBytes(mix.audioSize)} · ${formatSeconds(mix.durationSeconds)}). Drop a fast-start AAC-LC .m4a to replace it.`;
  } else {
    el.audioStatusText.textContent = "Drop a fast-start AAC-LC .m4a file or click to select.";
  }

  renderTracklistRows();
  updateLivePreview();
  el.editorHeading.scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderTracklistRows() {
  el.trackRowsContainer.innerHTML = "";
  state.tracklist.forEach((tr, idx) => {
    const row = document.createElement("div");
    row.className = "track-edit-row";
    row.innerHTML = `
      <input type="text" class="tr-time" value="${escapeHtml(tr.time || formatSeconds(tr.seconds))}" placeholder="00:00" />
      <input type="text" class="tr-title" value="${escapeHtml(tr.title || "")}" placeholder="Track title" />
      <input type="text" class="tr-artist" value="${escapeHtml(tr.artist || "")}" placeholder="Artist" />
      <div style="display:flex;gap:4px;">
        <button type="button" class="btn btn-secondary btn-sm tr-up" title="Move Up">&uarr;</button>
        <button type="button" class="btn btn-danger btn-sm tr-del" title="Remove">&times;</button>
      </div>
    `;

    row.querySelector(".tr-time").addEventListener("input", (e) => {
      tr.time = e.target.value;
      tr.seconds = parseTimestamp(e.target.value);
    });
    row.querySelector(".tr-title").addEventListener("input", (e) => {
      tr.title = e.target.value;
    });
    row.querySelector(".tr-artist").addEventListener("input", (e) => {
      tr.artist = e.target.value;
    });
    row.querySelector(".tr-up").addEventListener("click", () => {
      if (idx === 0) return;
      const tmp = state.tracklist[idx - 1];
      state.tracklist[idx - 1] = state.tracklist[idx];
      state.tracklist[idx] = tmp;
      renderTracklistRows();
    });
    row.querySelector(".tr-del").addEventListener("click", () => {
      state.tracklist.splice(idx, 1);
      renderTracklistRows();
    });

    el.trackRowsContainer.appendChild(row);
  });
}

function parseBulkTracklistText(raw) {
  const lines = String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    // Match optional leading timestamp like "00:00", "1:04:22", "[12:34]" or track index "01."
    const tsMatch = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(?:[-–|]\s*)?(.+)$/.exec(line);
    let timeStr = "00:00";
    let seconds = 0;
    let rest = line;

    if (tsMatch) {
      timeStr = tsMatch[1];
      seconds = parseTimestamp(timeStr);
      rest = tsMatch[2].trim();
    } else {
      rest = line.replace(/^\d+[\.\)]\s*/, "").trim();
    }

    let artist = "";
    let title = rest;
    const dashSplit = rest.split(/\s+[-–—]\s+/);
    if (dashSplit.length >= 2) {
      artist = dashSplit[0].trim();
      title = dashSplit.slice(1).join(" - ").trim();
    }

    if (title) {
      parsed.push({ time: timeStr, seconds, title, artist });
    }
  }
  return parsed;
}

async function ensureMixCreatedBeforeUpload() {
  if (state.editingId) return state.editingId;
  if (!el.fTitle.value.trim()) {
    el.fTitle.value = "Untitled Mix";
  }
  const saved = await saveMixMetadata();
  return saved.id;
}

async function saveMixMetadata() {
  const payload = {
    title: el.fTitle.value.trim(),
    artist: el.fArtist.value.trim(),
    subtitle: el.fSubtitle.value.trim(),
    slug: el.fSlug.value.trim(),
    genre: el.fGenre.value.trim(),
    recordedAt: el.fRecordedAt.value.trim(),
    description: el.fDescription.value,
    durationSeconds: Number(el.fDuration.value || 0),
    accentColor: el.accentColorInput.value,
    accentSecondary: el.accentSecondaryInput.value,
    published: el.fPublished.checked,
    tracklist: state.tracklist.map((t) => ({
      time: t.time || formatSeconds(t.seconds),
      seconds: Number.isFinite(Number(t.seconds)) ? Number(t.seconds) : parseTimestamp(t.time),
      title: t.title || "",
      artist: t.artist || "",
    })),
  };

  let data;
  if (state.editingId) {
    data = await apiJson(`/api/admin/mixes/${state.editingId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  } else {
    data = await apiJson("/api/admin/mixes", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }
  await loadMixes();
  loadMixIntoEditor(data.mix);
  return data.mix;
}

function rgbToHex(r, g, b) {
  return (
    "#" +
    [r, g, b]
      .map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0"))
      .join("")
  );
}

async function processAndUploadArtwork(file) {
  if (!state.r2Configured) {
    showToast("Enable R2 in Cloudflare Dashboard before uploading artwork");
    return;
  }
  try {
    const mixId = await ensureMixCreatedBeforeUpload();

    // Load image into canvas to extract ambient colors and resize to max 1400x1400
    const imgUrl = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = imgUrl;
    });

    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);

    // Sample dominant & darker ambient color
    const sample = document.createElement("canvas");
    sample.width = 24;
    sample.height = 24;
    const sctx = sample.getContext("2d");
    sctx.drawImage(img, 0, 0, 24, 24);
    const pixels = sctx.getImageData(0, 0, 24, 24).data;
    let r = 0, g = 0, b = 0, count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i];
      g += pixels[i + 1];
      b += pixels[i + 2];
      count++;
    }
    const primary = rgbToHex((r / count) * 0.55, (g / count) * 0.55, (b / count) * 0.55);
    const secondary = rgbToHex((r / count) * 0.22, (g / count) * 0.22, (b / count) * 0.22);
    el.accentColorInput.value = primary;
    el.accentSecondaryInput.value = secondary;
    updateLivePreview();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    URL.revokeObjectURL(imgUrl);

    el.artStatusText.textContent = "Uploading artwork...";
    const res = await fetch(`/api/admin/mixes/${mixId}/artwork`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/jpeg",
        "X-File-Name": "artwork.jpg",
      },
      body: blob,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || data.error || "Upload failed");

    // Persist extracted ambient colors
    await apiJson(`/api/admin/mixes/${mixId}`, {
      method: "PATCH",
      body: JSON.stringify({ accentColor: primary, accentSecondary: secondary }),
    });

    await Promise.all([loadUsage(), loadMixes()]);
    const refreshed = state.mixes.find((m) => m.id === mixId);
    if (refreshed) loadMixIntoEditor(refreshed);
    showToast("Artwork uploaded & glow colors updated");
  } catch (err) {
    showToast(`Artwork upload failed: ${err.message}`);
  }
}

document.getElementById("copyAudioCommand").addEventListener("click", async () => {
  const command = document.getElementById("audioCommand");
  try {
    await navigator.clipboard.writeText(command.textContent);
    showToast("FFmpeg command copied");
  } catch {
    window.getSelection()?.selectAllChildren(command);
    showToast("Command selected. Press ⌘C to copy.");
  }
});

async function uploadAudioFile(file) {
  if (state.activeUploadAbort) return showToast("An audio upload is already in progress");
  el.audioError.textContent = "";
  if (!state.r2Configured) {
    showToast("Enable R2 in Cloudflare Dashboard before uploading audio");
    return;
  }

  let abortInfo = null;
  const controller = new AbortController();
  state.activeUploadAbort = () => controller.abort();
  const selectedId = state.editingId;
  try {
    el.audioUploadProgress.classList.remove("hidden");
    el.audioUploadLabel.textContent = "Checking AAC-LC and streaming index…";
    el.audioUploadBar.style.width = "4%";
    checkAudioName(file.name);
    await inspectAudio(file.size, (offset, length) => file.slice(offset, offset + length).arrayBuffer());
    controller.signal.throwIfAborted();
    if (state.editingId !== selectedId) return;
    const mixId = await ensureMixCreatedBeforeUpload();
    controller.signal.throwIfAborted();
    const mime = "audio/mp4";
    const DIRECT_LIMIT = 50 * 1024 * 1024;

    if (file.size <= DIRECT_LIMIT) {
      el.audioUploadLabel.textContent = `Uploading ${formatBytes(file.size)}...`;
      el.audioUploadBar.style.width = "35%";
      const res = await fetch(`/api/admin/mixes/${mixId}/audio`, {
        method: "PUT",
        signal: controller.signal,
        headers: {
          "Content-Type": mime,
          "X-File-Name": encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || "Upload failed");
      el.audioUploadBar.style.width = "100%";
      await Promise.all([loadUsage(), loadMixes()]);
      if (state.editingId === mixId) loadMixIntoEditor(data.mix);
      showToast("Audio uploaded");
    } else {
      // Chunked 10 MiB R2 Multipart Upload
      const CHUNK_SIZE = 10 * 1024 * 1024;
      const startData = await apiJson(`/api/admin/mixes/${mixId}/audio/mpu/start`, {
        method: "POST",
        body: JSON.stringify({
          totalSize: file.size,
          mimeType: mime,
          filename: file.name,
        }),
      });

      const { uploadId, key } = startData;
      abortInfo = { mixId, uploadId, key };

      const totalParts = Math.ceil(file.size / CHUNK_SIZE);
      const parts = [];

      for (let partNum = 1; partNum <= totalParts; partNum++) {
        const start = (partNum - 1) * CHUNK_SIZE;
        const end = Math.min(file.size, start + CHUNK_SIZE);
        const chunk = file.slice(start, end);

        el.audioUploadLabel.textContent = `Uploading part ${partNum}/${totalParts} (${formatBytes(end)} / ${formatBytes(file.size)})`;
        const partRes = await fetch(
          `/api/admin/mixes/${mixId}/audio/mpu/part?uploadId=${encodeURIComponent(uploadId)}&key=${encodeURIComponent(key)}&partNumber=${partNum}`,
          {
            method: "PUT",
            signal: controller.signal,
            body: chunk,
          }
        );
        const partJson = await partRes.json();
        if (!partRes.ok) throw new Error(partJson.error || `Part ${partNum} failed`);
        parts.push({ partNumber: partJson.partNumber, etag: partJson.etag });
        el.audioUploadBar.style.width = `${Math.round((partNum / totalParts) * 95)}%`;
      }

      el.audioUploadLabel.textContent = "Finalizing multipart upload...";
      controller.signal.throwIfAborted();
      el.abortUploadBtn.disabled = true;
      const completeData = await apiJson(`/api/admin/mixes/${mixId}/audio/mpu/complete`, {
        method: "POST",
        body: JSON.stringify({
          uploadId,
          key,
          parts,
        }),
      });
      abortInfo = null;
      el.audioUploadBar.style.width = "100%";
      await Promise.all([loadUsage(), loadMixes()]);
      if (state.editingId === mixId) loadMixIntoEditor(completeData.mix);
      showToast("Large mix uploaded cleanly via R2 Multipart");
    }
  } catch (err) {
    if (err.name === "AbortError") {
      showToast("Upload cancelled");
    } else {
      el.audioError.textContent = err.message || "Upload failed. Please try again.";
    }
  } finally {
    if (abortInfo) {
      const { mixId, uploadId, key } = abortInfo;
      const query = new URLSearchParams({ uploadId, key });
      await fetch(`/api/admin/mixes/${mixId}/audio/mpu/abort?${query}`, { method: "DELETE" }).catch(() => {});
    }
    state.activeUploadAbort = null;
    el.abortUploadBtn.disabled = false;
    el.audioUploadProgress.classList.add("hidden");
  }
}

function bindDropzone(zoneEl, inputEl, onFile) {
  zoneEl.addEventListener("click", () => inputEl.click());
  inputEl.addEventListener("change", () => {
    if (inputEl.files?.[0]) onFile(inputEl.files[0]);
    inputEl.value = "";
  });
  zoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    zoneEl.classList.add("dragover");
  });
  zoneEl.addEventListener("dragleave", () => zoneEl.classList.remove("dragover"));
  zoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    zoneEl.classList.remove("dragover");
    if (e.dataTransfer.files?.[0]) onFile(e.dataTransfer.files[0]);
  });
}

// Event Listeners
el.loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.loginError.classList.add("hidden");
  try {
    await apiJson("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ passcode: el.passcodeInput.value }),
    });
    el.passcodeInput.value = "";
    enterStudio();
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.classList.remove("hidden");
  }
});

el.logoutBtn.addEventListener("click", async () => {
  if (state.authMode === "access") {
    window.location.href = "/cdn-cgi/access/logout";
    return;
  }
  await apiJson("/api/admin/logout", { method: "POST" }).catch(() => {});
  el.studioView.classList.add("hidden");
  el.loginView.classList.remove("hidden");
});

el.refreshUsageBtn.addEventListener("click", () => {
  loadUsage().then(() => showToast("Usage refreshed")).catch((e) => showToast(e.message));
});

el.cleanupPendingBtn.addEventListener("click", async () => {
  try {
    const res = await apiJson("/api/admin/cleanup-pending", { method: "POST" });
    await loadUsage();
    showToast(`Cleaned ${res.cleaned} stale upload(s)`);
  } catch (err) {
    showToast(err.message);
  }
});

el.saveLockoutBtn.addEventListener("click", async () => {
  try {
    await apiJson("/api/admin/lockout", {
      method: "POST",
      body: JSON.stringify({
        manualLockout: el.manualLockoutToggle.checked,
        downloadsEnabled: el.downloadsEnabledToggle.checked,
        lockoutMessage: el.lockoutMessageInput.value,
      }),
    });
    await loadUsage();
    showToast(el.manualLockoutToggle.checked ? "Public playback LOCKED" : "Controls updated");
  } catch (err) {
    showToast(err.message);
  }
});

el.newMixBtn.addEventListener("click", resetEditor);

el.mixForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await saveMixMetadata();
    showToast("Mix saved");
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
  }
});

el.deleteMixBtn.addEventListener("click", async () => {
  if (!state.editingId) return;
  if (!confirm("Delete this mix and remove its audio & artwork from R2?")) return;
  try {
    await apiJson(`/api/admin/mixes/${state.editingId}`, { method: "DELETE" });
    await Promise.all([loadUsage(), loadMixes()]);
    resetEditor();
    showToast("Mix deleted");
  } catch (err) {
    showToast(err.message);
  }
});

el.addTrackRowBtn.addEventListener("click", () => {
  state.tracklist.push({ time: "00:00", seconds: 0, title: "", artist: "" });
  renderTracklistRows();
});

el.parseBulkBtn.addEventListener("click", () => {
  const parsed = parseBulkTracklistText(el.bulkTrackInput.value);
  if (!parsed.length) {
    showToast("Could not parse any tracks");
    return;
  }
  state.tracklist = parsed;
  renderTracklistRows();
  showToast(`Parsed ${parsed.length} tracks`);
});

el.abortUploadBtn.addEventListener("click", () => {
  if (state.activeUploadAbort) state.activeUploadAbort();
});

[el.fTitle, el.fArtist, el.fSubtitle, el.fGenre, el.accentColorInput, el.accentSecondaryInput].forEach((input) => {
  input.addEventListener("input", updateLivePreview);
});

bindDropzone(el.artDropzone, el.artFileInput, processAndUploadArtwork);
bindDropzone(el.audioDropzone, el.audioFileInput, uploadAudioFile);

const THEME_CYCLE = ["auto", "light", "dark"];
const THEME_LABELS = { auto: "Auto", light: "Light", dark: "Dark" };
const colorSchemeQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function getThemePref() {
  const saved = localStorage.getItem("cs_theme") || "auto";
  return THEME_CYCLE.includes(saved) ? saved : "auto";
}

function resolveTheme(pref) {
  if (pref === "light" || pref === "dark") return pref;
  return colorSchemeQuery && !colorSchemeQuery.matches ? "light" : "dark";
}

function applyTheme(pref, { announce = false } = {}) {
  const valid = THEME_CYCLE.includes(pref) ? pref : "auto";
  localStorage.setItem("cs_theme", valid);
  const resolved = resolveTheme(valid);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = valid;
  if (el.themeColorMeta) {
    el.themeColorMeta.setAttribute("content", resolved === "light" ? "#f2f2f7" : "#000000");
  }
  if (el.adminThemeBtn) {
    el.adminThemeBtn.textContent = `Theme: ${THEME_LABELS[valid]}`;
  }
  if (announce) {
    const desc = valid === "auto" ? `Auto (${THEME_LABELS[resolved]})` : THEME_LABELS[valid];
    showToast(`Theme: ${desc}`);
  }
}

el.adminThemeBtn?.addEventListener("click", () => {
  const cur = getThemePref();
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(cur) + 1) % THEME_CYCLE.length];
  applyTheme(next, { announce: true });
});

colorSchemeQuery?.addEventListener("change", () => {
  if (getThemePref() === "auto") applyTheme("auto");
});

applyTheme(getThemePref());
checkSession();
