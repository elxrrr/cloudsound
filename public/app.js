/* CloudSound PWA Player */

const state = {
  mixes: [],
  activeIndex: -1,
  isPlaying: false,
  isBuffering: false,
  notesOpen: false,
  playerOpen: false,
  isDraggingSeek: false,
  isDraggingVolume: false,
  favorites: new Set(JSON.parse(localStorage.getItem("cs_favorites") || "[]")),
  volume: Number(localStorage.getItem("cs_volume") ?? "1"),
  r2Configured: true,
  downloadsEnabled: true,
  playReportedForId: null,
  streamTokenRefreshedForId: null,
  isDownloading: false,
};

const el = {
  themeColorMeta: document.getElementById("themeColorMeta"),
  stickyHeader: document.getElementById("stickyHeader"),
  stickyThemeBtn: document.getElementById("stickyThemeBtn"),
  themeToggleBtn: document.getElementById("themeToggleBtn"),
  mixGrid: document.getElementById("mixGrid"),
  emptyState: document.getElementById("emptyState"),
  nowPlayingBtn: document.getElementById("dockHomeBtn"),
  dockSearchBtn: document.getElementById("dockSearchBtn"),
  miniPlayer: document.getElementById("miniPlayer"),
  miniArt: document.getElementById("miniArt"),
  miniArtPlaceholder: document.getElementById("miniArtPlaceholder"),
  miniTitle: document.getElementById("miniTitle"),
  miniArtist: document.getElementById("miniArtist"),
  miniPlayBtn: document.getElementById("miniPlayBtn"),
  miniPlayIcon: document.getElementById("miniPlayIcon"),
  miniProgressFill: document.getElementById("miniProgressFill"),
  searchOverlay: document.getElementById("searchOverlay"),
  searchInput: document.getElementById("searchInput"),
  searchClearBtn: document.getElementById("searchClearBtn"),
  searchCancelBtn: document.getElementById("searchCancelBtn"),
  searchResults: document.getElementById("searchResults"),
  playerSheet: document.getElementById("playerSheet"),
  playerAmbient: document.getElementById("playerAmbient"),
  playerGrabberArea: document.getElementById("playerGrabberArea"),
  playerGrabberBtn: document.getElementById("playerGrabberBtn"),
  compactArt: document.getElementById("compactArt"),
  compactArtPlaceholder: document.getElementById("compactArtPlaceholder"),
  compactTitle: document.getElementById("compactTitle"),
  compactArtist: document.getElementById("compactArtist"),
  compactDownloadBtn: document.getElementById("compactDownloadBtn"),
  compactMoreBtn: document.getElementById("compactMoreBtn"),
  artworkFrame: document.getElementById("artworkFrame"),
  playerArt: document.getElementById("playerArt"),
  playerArtPlaceholder: document.getElementById("playerArtPlaceholder"),
  notesStage: document.getElementById("notesStage"),
  notesChips: document.getElementById("notesChips"),
  notesDescriptionSection: document.getElementById("notesDescriptionSection"),
  notesDescription: document.getElementById("notesDescription"),
  notesTracklistSection: document.getElementById("notesTracklistSection"),
  notesTracklist: document.getElementById("notesTracklist"),
  playerTitle: document.getElementById("playerTitle"),
  playerArtist: document.getElementById("playerArtist"),
  favoriteBtn: document.getElementById("favoriteBtn"),
  favoriteIcon: document.getElementById("favoriteIcon"),
  downloadMixBtn: document.getElementById("downloadMixBtn"),
  playerMoreBtn: document.getElementById("playerMoreBtn"),
  scrubberBar: document.getElementById("scrubberBar"),
  scrubberFill: document.getElementById("scrubberFill"),
  scrubberChapters: document.getElementById("scrubberChapters"),
  timeElapsed: document.getElementById("timeElapsed"),
  timeRemaining: document.getElementById("timeRemaining"),
  prevBtn: document.getElementById("prevBtn"),
  playPauseBtn: document.getElementById("playPauseBtn"),
  playPauseIcon: document.getElementById("playPauseIcon"),
  bufferingSpinner: document.getElementById("bufferingSpinner"),
  nextBtn: document.getElementById("nextBtn"),
  volumeBar: document.getElementById("volumeBar"),
  volumeFill: document.getElementById("volumeFill"),
  notesToggleBtn: document.getElementById("notesToggleBtn"),
  airplayBtn: document.getElementById("airplayBtn"),
  queueBtn: document.getElementById("queueBtn"),
  queueDrawer: document.getElementById("queueDrawer"),
  queueBackdrop: document.getElementById("queueBackdrop"),
  queueCloseBtn: document.getElementById("queueCloseBtn"),
  queueList: document.getElementById("queueList"),
  moreMenuDrawer: document.getElementById("moreMenuDrawer"),
  moreMenuBackdrop: document.getElementById("moreMenuBackdrop"),
  moreMenuHeader: document.getElementById("moreMenuHeader"),
  downloadFromMenuBtn: document.getElementById("downloadFromMenuBtn"),
  copyMixLinkBtn: document.getElementById("copyMixLinkBtn"),
  copyTimestampLinkBtn: document.getElementById("copyTimestampLinkBtn"),
  openNotesFromMenuBtn: document.getElementById("openNotesFromMenuBtn"),
  cycleThemeFromMenuBtn: document.getElementById("cycleThemeFromMenuBtn"),
  moreMenuCancelBtn: document.getElementById("moreMenuCancelBtn"),
  lockoutOverlay: document.getElementById("lockoutOverlay"),
  lockoutReasonText: document.getElementById("lockoutReasonText"),
  lockoutResetText: document.getElementById("lockoutResetText"),
  lockoutRetryBtn: document.getElementById("lockoutRetryBtn"),
  toast: document.getElementById("toast"),
  audio: document.getElementById("audioEl"),
};

const PLAY_SVG =
  '<path d="M7.5 4.4a1 1 0 0 1 1.52-.85l11.2 7.1a1 1 0 0 1 0 1.7l-11.2 7.1A1 1 0 0 1 7.5 18.6V4.4Z"/>';
const PAUSE_SVG =
  '<rect x="6.5" y="4.5" width="4" height="15" rx="1.2"/><rect x="13.5" y="4.5" width="4" height="15" rx="1.2"/>';

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.toast.classList.add("hidden"), 2400);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function formatDurationBadge(sec) {
  const s = Math.floor(Number(sec) || 0);
  if (!s) return "";
  const mins = Math.round(s / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  }
  return `${mins} min`;
}

function formatSize(bytes) {
  const b = Number(bytes || 0);
  if (!b) return "";
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${Math.round(b / 1024 ** 2)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

function formatCodecShort(mime) {
  if (!mime) return "";
  const m = mime.toLowerCase();
  if (m.includes("flac")) return "FLAC";
  if (m.includes("mp4") || m.includes("aac") || m.includes("m4a")) return "AAC";
  if (m.includes("opus") || m.includes("ogg")) return "Opus";
  if (m.includes("mpeg") || m.includes("mp3")) return "MP3";
  if (m.includes("wav")) return "WAV";
  return "";
}

function currentMix() {
  return state.activeIndex >= 0 ? state.mixes[state.activeIndex] : null;
}

function showLockout(info) {
  el.audio.pause();
  state.isPlaying = false;
  updatePlayIcons();

  const reasonMap = {
    MANUAL_LOCKOUT: "Playback has been manually paused by the owner.",
    DAILY_WORKER_LIMIT: "Daily free-tier request cap reached to keep hosting completely free.",
    DAILY_CLASS_B_LIMIT: "Daily free-tier streaming cap reached to keep hosting completely free.",
    DAILY_BANDWIDTH_LIMIT: "Daily free-tier bandwidth cap reached to keep hosting completely free.",
    MONTHLY_CLASS_B_LIMIT: "Monthly free-tier streaming cap reached to keep hosting completely free.",
  };

  el.lockoutReasonText.textContent =
    info?.lockoutMessage || reasonMap[info?.reason || info?.lockReason] || "Playback paused to stay within Cloudflare's free tier.";

  if (info?.resetsAt) {
    const dt = new Date(info.resetsAt);
    el.lockoutResetText.textContent = `Resets automatically at ${dt.toUTCString()}`;
  } else {
    el.lockoutResetText.textContent = "Check back soon.";
  }

  el.lockoutOverlay.classList.remove("hidden");
}

function hideLockout() {
  el.lockoutOverlay.classList.add("hidden");
}

async function checkStatusAndLoad() {
  try {
    const mixRes = await fetch("/api/mixes");
    if (mixRes.status === 503) {
      const err = await mixRes.json().catch(() => ({}));
      showLockout(err);
      return;
    }
    if (!mixRes.ok) throw new Error(`Catalogue request failed (${mixRes.status})`);
    const data = await mixRes.json();
    hideLockout();
    state.r2Configured = Boolean(data.r2Configured);
    if (typeof data.downloadsEnabled === "boolean") {
      state.downloadsEnabled = data.downloadsEnabled;
    }
    const activeId = currentMix()?.id;
    state.mixes = Array.isArray(data.mixes) ? data.mixes : [];
    state.activeIndex = state.mixes.findIndex((mix) => mix.id === activeId);
    searchIndex = null;
    el.queueList.replaceChildren();
    if (!el.queueDrawer.classList.contains("hidden")) renderQueue();
    renderGrid();
    updateDownloadButtons();
    handleDeepLink();
  } catch (err) {
    console.error("Failed to load mixes", err);
    showToast("Could not connect to CloudSound");
  }
}

function handleDeepLink() {
  if (!state.mixes.length) return;
  const url = new URL(window.location.href);
  let targetSlug = url.searchParams.get("mix");
  if (!targetSlug && url.pathname.startsWith("/mix/")) {
    targetSlug = decodeURIComponent(url.pathname.slice(5).replace(/\/+$/, ""));
  }
  const t = Number(url.searchParams.get("t") || 0);

  if (targetSlug) {
    const idx = state.mixes.findIndex((m) => m.slug === targetSlug || m.id === targetSlug);
    if (idx >= 0) {
      selectMix(idx, { autoplay: false, openSheet: true, startTime: Number.isFinite(t) ? t : 0 });
      return;
    }
  }

  // Restore last played mix gently into mini-player without autoplaying
  const lastId = localStorage.getItem("cs_last_mix_id");
  if (lastId && state.activeIndex === -1) {
    const idx = state.mixes.findIndex((m) => m.id === lastId);
    if (idx >= 0) {
      selectMix(idx, { autoplay: false, openSheet: false });
    }
  }
}

// Only the two affected cards change when playback moves between mixes.
let gridIndex = -1;
let searchIndex = null;
function syncActiveCard() {
  const cards = el.mixGrid.children;
  const next = state.activeIndex;
  if (gridIndex !== next) {
    const old = cards[gridIndex];
    old?.querySelector(".mix-card-title").classList.remove("active");
    old?.querySelector(".mix-eq-badge")?.remove();
    const card = cards[next];
    if (card) {
      card.querySelector(".mix-card-title").classList.add("active");
      const badge = document.createElement("div");
      badge.className = "mix-eq-badge";
      badge.innerHTML = '<span class="eq-bar"></span>'.repeat(3);
      card.querySelector(".mix-art-wrap").appendChild(badge);
    }
    gridIndex = next;
  }
  cards[next]?.querySelector(".mix-eq-badge")?.classList.toggle("paused", !state.isPlaying);
}

function renderGrid() {
  el.mixGrid.innerHTML = "";
  if (!state.mixes.length) {
    el.emptyState.classList.remove("hidden");
    return;
  }
  el.emptyState.classList.add("hidden");

  gridIndex = -1;
  state.mixes.forEach((mix, index) => {
    const btn = document.createElement("button");
    btn.className = "mix-card";
    btn.type = "button";

    const artHtml = mix.artworkUrl
      ? `<img class="mix-art-img" src="${mix.artworkUrl}" alt="${escapeHtml(mix.title)}" loading="lazy" />`
      : `<div class="mix-art-fallback" style="background:linear-gradient(145deg,${escapeHtml(mix.accentColor)},${escapeHtml(mix.accentSecondary)})">
           <svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>
         </div>`;

    btn.innerHTML = `
      <div class="mix-art-wrap">
        ${artHtml}
        <span class="mix-card-hover-play" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">${PLAY_SVG}</svg>
        </span>
      </div>
      <div class="mix-card-title">${escapeHtml(mix.title)}</div>
      <div class="mix-card-artist">${escapeHtml(mix.artist || mix.subtitle || "DJ Mix")}</div>
    `;

    btn.addEventListener("click", () => {
      if (currentMix()?.id === mix.id && el.audio.src) {
        openPlayerSheet();
      } else {
        selectMix(index, { autoplay: true, openSheet: true });
      }
    });

    el.mixGrid.appendChild(btn);
  });
  syncActiveCard();
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setArtImage(imgEl, placeholderEl, url, accent1, accent2) {
  if (url) {
    imgEl.src = url;
    imgEl.classList.remove("hidden");
    placeholderEl.classList.add("hidden");
  } else {
    imgEl.removeAttribute("src");
    imgEl.classList.add("hidden");
    placeholderEl.classList.remove("hidden");
    placeholderEl.style.background = `linear-gradient(145deg, ${accent1}, ${accent2})`;
  }
}

function selectMix(index, { autoplay = true, openSheet = true, startTime = 0 } = {}) {
  const mix = state.mixes[index];
  if (!mix) return;

  state.activeIndex = index;
  state.playReportedForId = null;
  state.streamTokenRefreshedForId = null;
  localStorage.setItem("cs_last_mix_id", mix.id);

  // Ambient colors
  document.documentElement.style.setProperty("--accent-1", mix.accentColor || "#2c1518");
  document.documentElement.style.setProperty("--accent-2", mix.accentSecondary || "#0d0c0e");

  // Titles
  const sub = mix.artist || mix.subtitle || "DJ Mix";
  el.miniTitle.textContent = mix.title;
  el.miniArtist.textContent = sub;
  el.playerTitle.textContent = mix.title;
  el.playerArtist.textContent = sub;
  el.compactTitle.textContent = mix.title;
  el.compactArtist.textContent = sub;

  // Artwork
  setArtImage(el.miniArt, el.miniArtPlaceholder, mix.artworkUrl, mix.accentColor, mix.accentSecondary);
  setArtImage(el.playerArt, el.playerArtPlaceholder, mix.artworkUrl, mix.accentColor, mix.accentSecondary);
  setArtImage(el.compactArt, el.compactArtPlaceholder, mix.artworkUrl, mix.accentColor, mix.accentSecondary);

  // Favorite & Download
  updateFavoriteIcon();
  updateDownloadButtons();

  // Notes & Tracklist
  renderNotesAndTracklist(mix);
  renderScrubberChapters(mix);

  // Load Audio
  if (mix.audioUrl) {
    el.audio.src = mix.audioUrl;
    el.audio.load();
    if (startTime > 0) {
      const applyStart = () => {
        el.audio.currentTime = startTime;
        el.audio.removeEventListener("loadedmetadata", applyStart);
      };
      el.audio.addEventListener("loadedmetadata", applyStart);
    }
    if (autoplay) {
      el.audio.play().catch((err) => {
        console.warn("Playback prevented or failed:", err);
      });
    }
  } else {
    el.audio.removeAttribute("src");
    el.audio.load();
    state.isPlaying = false;
    updatePlayIcons();
    if (autoplay) {
      showToast("Audio is not available for this mix yet");
    }
  }

  updateMediaSession(mix);
  updateTimelineUI();
  syncActiveCard();
  if (!el.queueDrawer.classList.contains("hidden")) renderQueue();

  if (openSheet) openPlayerSheet();
}

function renderNotesAndTracklist(mix) {
  // Chips
  el.notesChips.innerHTML = "";
  const chips = [];
  if (mix.genre) chips.push(mix.genre);
  if (mix.recordedAt) chips.push(mix.recordedAt);
  const dur = formatDurationBadge(mix.durationSeconds);
  if (dur) chips.push(dur);
  if (mix.audioBitrateKbps) chips.push(`${mix.audioBitrateKbps} kbps`);
  const codec = formatCodecShort(mix.audioMime);
  if (codec) chips.push(codec);
  const sizeLabel = formatSize(mix.audioSize);
  if (sizeLabel) chips.push(sizeLabel);
  chips.forEach((label) => {
    const span = document.createElement("span");
    span.className = "notes-chip";
    span.textContent = label;
    el.notesChips.appendChild(span);
  });

  // Description
  if (mix.description && mix.description.trim()) {
    el.notesDescriptionSection.classList.remove("hidden");
    el.notesDescription.textContent = mix.description;
  } else {
    el.notesDescriptionSection.classList.add("hidden");
  }

  // Tracklist
  activeTrackIndex = -1;
  el.notesTracklist.innerHTML = "";
  if (Array.isArray(mix.tracklist) && mix.tracklist.length > 0) {
    el.notesTracklistSection.classList.remove("hidden");
    mix.tracklist.forEach((track, idx) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "track-row";
      row.dataset.seconds = String(track.seconds || 0);
      row.dataset.index = String(idx);
      row.innerHTML = `
        <span class="track-time">${escapeHtml(track.time || formatTime(track.seconds))}</span>
        <span class="track-info">
          <div class="track-title">${escapeHtml(track.title)}</div>
          ${track.artist ? `<div class="track-artist">${escapeHtml(track.artist)}</div>` : ""}
        </span>
      `;
      row.addEventListener("click", () => {
        if (!mix.audioUrl) return;
        el.audio.currentTime = Number(track.seconds || 0);
        if (el.audio.paused) {
          el.audio.play().catch(() => {});
        }
        updateTimelineUI();
      });
      el.notesTracklist.appendChild(row);
    });
  } else {
    el.notesTracklistSection.classList.add("hidden");
  }

  if (!mix.description?.trim() && (!mix.tracklist || mix.tracklist.length === 0)) {
    el.notesDescriptionSection.classList.remove("hidden");
    el.notesDescription.textContent = "No description or track listing added for this mix yet.";
  }
}

function renderScrubberChapters(mix) {
  el.scrubberChapters.innerHTML = "";
  const dur = Number(el.audio.duration || mix?.durationSeconds || 0);
  if (!dur || !Array.isArray(mix?.tracklist)) return;
  mix.tracklist.forEach((tr) => {
    if (!tr.seconds || tr.seconds <= 0 || tr.seconds >= dur) return;
    const dot = document.createElement("span");
    dot.className = "scrubber-chapter-dot";
    dot.style.left = `${(tr.seconds / dur) * 100}%`;
    el.scrubberChapters.appendChild(dot);
  });
}

let activeTrackIndex = -1;
function updateActiveTrackHighlight(currentSec) {
  const tracks = currentMix()?.tracklist;
  if (!tracks?.length) return;
  // Keep the current highlight until a boundary is crossed. Seeks may go backwards.
  if ((activeTrackIndex < 0 || currentSec >= tracks[activeTrackIndex]?.seconds) &&
      (activeTrackIndex + 1 === tracks.length || currentSec < tracks[activeTrackIndex + 1].seconds)) return;
  let low = 0, high = tracks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (tracks[mid].seconds <= currentSec) low = mid + 1;
    else high = mid;
  }
  const rows = el.notesTracklist.children;
  rows[activeTrackIndex]?.classList.remove("active");
  activeTrackIndex = low - 1;
  rows[activeTrackIndex]?.classList.add("active");
}

function updateTimelineUI() {
  const mix = currentMix();
  const dur = Number.isFinite(el.audio.duration) && el.audio.duration > 0
    ? el.audio.duration
    : Number(mix?.durationSeconds || 0);
  const cur = Number.isFinite(el.audio.currentTime) ? el.audio.currentTime : 0;
  const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

  if (!state.isDraggingSeek) {
    el.scrubberFill.style.width = `${pct}%`;
    el.miniProgressFill.style.width = `${pct}%`;
    el.timeElapsed.textContent = formatTime(cur);
    el.timeRemaining.textContent = dur > 0 ? `-${formatTime(Math.max(0, dur - cur))}` : "-0:00";
  }

  updateActiveTrackHighlight(cur);

  if ("mediaSession" in navigator && dur > 0 && typeof navigator.mediaSession.setPositionState === "function") {
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: el.audio.playbackRate || 1,
        position: Math.min(cur, dur),
      });
    } catch {
      // Ignore invalid position errors during transitions
    }
  }
}

function updatePlayIcons() {
  const icon = state.isPlaying ? PAUSE_SVG : PLAY_SVG;
  el.miniPlayIcon.innerHTML = icon;
  el.playPauseIcon.innerHTML = icon;
  el.artworkFrame.classList.toggle("playing", state.isPlaying);
  el.artworkFrame.classList.toggle("paused", !state.isPlaying);
  el.bufferingSpinner.classList.toggle("hidden", !state.isBuffering);
  syncActiveCard();
}

function togglePlayPause() {
  const mix = currentMix();
  if (!mix) {
    if (state.mixes.length > 0) selectMix(0, { autoplay: true, openSheet: false });
    return;
  }
  if (!mix.audioUrl) {
    showToast("No audio file uploaded for this mix");
    return;
  }
  if (el.audio.paused) {
    el.audio.play().catch(() => {});
  } else {
    el.audio.pause();
  }
}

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

function syncThemeColorMeta() {
  if (!el.themeColorMeta) return;
  if (state.playerOpen) {
    el.themeColorMeta.setAttribute("content", "#111011");
    return;
  }
  const resolved = document.documentElement.dataset.theme || "dark";
  el.themeColorMeta.setAttribute("content", resolved === "light" ? "#ffffff" : "#000000");
}

function updateThemeUI(pref) {
  const label = THEME_LABELS[pref] || "Auto";
  [el.themeToggleBtn, el.stickyThemeBtn].forEach((btn) => {
    if (!btn) return;
    const span = btn.querySelector(".theme-pill-label");
    if (span) span.textContent = label;
    btn.setAttribute("aria-label", `Appearance: ${label}`);
  });
  if (el.cycleThemeFromMenuBtn) {
    el.cycleThemeFromMenuBtn.textContent = `Appearance: ${label}`;
  }
}

function applyTheme(pref, { announce = false } = {}) {
  const valid = THEME_CYCLE.includes(pref) ? pref : "auto";
  localStorage.setItem("cs_theme", valid);
  const resolved = resolveTheme(valid);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = valid;
  updateThemeUI(valid);
  syncThemeColorMeta();
  if (announce) {
    const modeDesc = valid === "auto" ? `Auto (${THEME_LABELS[resolved]})` : THEME_LABELS[valid];
    showToast(`Appearance: ${modeDesc}`);
  }
}

function cycleTheme() {
  const cur = getThemePref();
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(cur) + 1) % THEME_CYCLE.length];
  applyTheme(next, { announce: true });
}

function openPlayerSheet() {
  state.playerOpen = true;
  el.playerSheet.classList.add("open");
  el.playerSheet.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  syncThemeColorMeta();
}

function closePlayerSheet() {
  state.playerOpen = false;
  el.playerSheet.classList.remove("open");
  el.playerSheet.style.transform = "";
  el.playerSheet.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  syncThemeColorMeta();
}

function toggleNotesMode(force) {
  state.notesOpen = typeof force === "boolean" ? force : !state.notesOpen;
  el.playerSheet.classList.toggle("notes-mode", state.notesOpen);
  el.notesToggleBtn.classList.toggle("active", state.notesOpen);
  el.notesToggleBtn.setAttribute("aria-pressed", String(state.notesOpen));
  el.notesStage.setAttribute("aria-hidden", String(!state.notesOpen));
}

function updateFavoriteIcon() {
  const mix = currentMix();
  const fav = mix ? state.favorites.has(mix.id) : false;
  el.favoriteBtn.classList.toggle("favorited", fav);
  el.favoriteIcon.setAttribute("fill", fav ? "currentColor" : "none");
}

const COOLDOWN_KEY = "cs_dl_cooldowns";

function readCooldowns() {
  try {
    return JSON.parse(localStorage.getItem(COOLDOWN_KEY) || "{}");
  } catch {
    return {};
  }
}

function getCooldownUntil(mixId) {
  if (!mixId) return 0;
  const map = readCooldowns();
  const ts = Number(map[mixId] || 0);
  if (ts > Date.now()) return ts;
  if (ts > 0) {
    delete map[mixId];
    localStorage.setItem(COOLDOWN_KEY, JSON.stringify(map));
  }
  return 0;
}

function setCooldownUntil(mixId, nextAllowedAt) {
  if (!mixId || !nextAllowedAt) return;
  const ts = typeof nextAllowedAt === "number" ? nextAllowedAt : Date.parse(nextAllowedAt);
  if (!Number.isFinite(ts) || ts <= Date.now()) return;
  const map = readCooldowns();
  map[mixId] = ts;
  localStorage.setItem(COOLDOWN_KEY, JSON.stringify(map));
}

function formatCooldownRemaining(untilMs) {
  const sec = Math.max(60, Math.ceil((untilMs - Date.now()) / 1000));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function updateDownloadButtons() {
  const mix = currentMix();
  const allowed = state.downloadsEnabled !== false;
  const canDownload = Boolean(allowed && mix && mix.hasAudio && state.r2Configured);
  const cooldownUntil = mix ? getCooldownUntil(mix.id) : 0;
  const onCooldown = cooldownUntil > Date.now();

  el.downloadMixBtn.classList.toggle("hidden", !allowed);
  el.compactDownloadBtn.classList.toggle("hidden", !allowed);
  el.downloadFromMenuBtn.classList.toggle("hidden", !allowed);

  el.downloadMixBtn.disabled = !canDownload || state.isDownloading;
  el.compactDownloadBtn.disabled = !canDownload || state.isDownloading;
  el.downloadFromMenuBtn.disabled = !canDownload || state.isDownloading;

  el.downloadMixBtn.classList.toggle("downloading", state.isDownloading);
  el.compactDownloadBtn.classList.toggle("downloading", state.isDownloading);
  el.downloadMixBtn.classList.toggle("downloaded", !state.isDownloading && onCooldown);
  el.compactDownloadBtn.classList.toggle("downloaded", !state.isDownloading && onCooldown);

  if (mix && mix.hasAudio && onCooldown) {
    const rem = formatCooldownRemaining(cooldownUntil);
    el.downloadFromMenuBtn.textContent = `Downloaded \u00b7 Available in ${rem}`;
    el.downloadMixBtn.title = `Available again in ${rem}`;
    el.compactDownloadBtn.title = `Available again in ${rem}`;
  } else if (mix && mix.hasAudio) {
    const parts = [formatSize(mix.audioSize), formatCodecShort(mix.audioMime)].filter(Boolean);
    el.downloadFromMenuBtn.textContent = parts.length
      ? `Download for Offline (${parts.join(" \u00b7 ")})`
      : "Download for Offline Listening";
    el.downloadMixBtn.title = "Download for Offline";
    el.compactDownloadBtn.title = "Download for Offline";
  } else {
    el.downloadFromMenuBtn.textContent = "Download for Offline Listening";
  }
}

async function downloadCurrentMix() {
  const mix = currentMix();
  if (!mix || !mix.hasAudio) {
    showToast("No audio file uploaded for this mix yet");
    return;
  }
  if (state.downloadsEnabled === false) {
    showToast("Offline downloads are currently disabled");
    return;
  }
  const existingCooldown = getCooldownUntil(mix.id);
  if (existingCooldown > Date.now()) {
    showToast(`Already downloaded \u2014 available again in ${formatCooldownRemaining(existingCooldown)}`);
    return;
  }
  if (state.isDownloading) return;

  state.isDownloading = true;
  updateDownloadButtons();
  try {
    const res = await fetch(`/api/mixes/${mix.id}/download-token`, { method: "POST" });
    if (res.status === 503) {
      const err = await res.json().catch(() => ({}));
      if (err.error === "QUOTA_LOCKED") {
        showLockout(err);
        return;
      }
      showToast(err.message || "Storage not configured");
      return;
    }
    if (res.status === 429) {
      const err = await res.json().catch(() => ({}));
      if (err.error === "DOWNLOAD_LIMIT_24H") {
        setCooldownUntil(mix.id, err.nextAllowedAt);
        const rem = err.nextAllowedAt ? ` (${formatCooldownRemaining(Date.parse(err.nextAllowedAt))} left)` : "";
        showToast(`1 download per mix every 24h${rem}`);
        return;
      }
      showToast("Download rate limit reached \u2014 please wait a few minutes");
      return;
    }
    if (res.status === 403) {
      const err = await res.json().catch(() => ({}));
      if (err.error === "DOWNLOADS_DISABLED") {
        state.downloadsEnabled = false;
        updateDownloadButtons();
      }
      showToast(err.message || "Downloads are currently disabled");
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.downloadUrl) {
      throw new Error(data.error || "Download unavailable");
    }

    if (data.nextAllowedAt) {
      setCooldownUntil(mix.id, data.nextAllowedAt);
    }

    const a = document.createElement("a");
    a.href = data.downloadUrl;
    if (data.filename) a.download = data.filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();

    const sizeTxt = formatSize(data.audioSize || mix.audioSize);
    showToast(sizeTxt ? `Downloading ${mix.title} (${sizeTxt})` : `Downloading ${mix.title}`);
  } catch (err) {
    showToast(err.message || "Could not start download");
  } finally {
    state.isDownloading = false;
    updateDownloadButtons();
  }
}

function toggleFavorite() {
  const mix = currentMix();
  if (!mix) return;
  if (state.favorites.has(mix.id)) {
    state.favorites.delete(mix.id);
    showToast("Removed from Favorites");
  } else {
    state.favorites.add(mix.id);
    showToast("Added to Favorites");
  }
  localStorage.setItem("cs_favorites", JSON.stringify([...state.favorites]));
  updateFavoriteIcon();
}

function skipPrev() {
  const mix = currentMix();
  if (!mix) return;
  const cur = el.audio.currentTime || 0;
  // If mix has tracklist chapters, jump to previous chapter when inside mix
  if (Array.isArray(mix.tracklist) && mix.tracklist.length > 0) {
    const prevChapter = [...mix.tracklist].reverse().find((t) => Number(t.seconds) < cur - 3);
    if (prevChapter) {
      el.audio.currentTime = Number(prevChapter.seconds);
      return;
    }
  }
  if (cur > 5) {
    el.audio.currentTime = Math.max(0, cur - 15);
    return;
  }
  if (state.mixes.length > 1) {
    const prevIdx = (state.activeIndex - 1 + state.mixes.length) % state.mixes.length;
    selectMix(prevIdx, { autoplay: true, openSheet: state.playerOpen });
  } else {
    el.audio.currentTime = 0;
  }
}

function skipNext() {
  const mix = currentMix();
  if (!mix) return;
  const cur = el.audio.currentTime || 0;
  if (Array.isArray(mix.tracklist) && mix.tracklist.length > 0) {
    const nextChapter = mix.tracklist.find((t) => Number(t.seconds) > cur + 1);
    if (nextChapter) {
      el.audio.currentTime = Number(nextChapter.seconds);
      return;
    }
  }
  if (state.mixes.length > 1) {
    const nextIdx = (state.activeIndex + 1) % state.mixes.length;
    selectMix(nextIdx, { autoplay: true, openSheet: state.playerOpen });
  } else if (Number.isFinite(el.audio.duration)) {
    el.audio.currentTime = Math.min(el.audio.duration, cur + 30);
  }
}

function updateMediaSession(mix) {
  if (!("mediaSession" in navigator) || !mix) return;
  const artwork = mix.artworkUrl
    ? [{ src: new URL(mix.artworkUrl, window.location.origin).href, sizes: "1024x1024", type: mix.artworkMime || "image/jpeg" }]
    : [];
  navigator.mediaSession.metadata = new MediaMetadata({
    title: mix.title,
    artist: mix.artist || mix.subtitle || "CloudSound",
    album: mix.genre || "CloudSound Mixes",
    artwork,
  });

  navigator.mediaSession.setActionHandler("play", () => el.audio.play().catch(() => {}));
  navigator.mediaSession.setActionHandler("pause", () => el.audio.pause());
  navigator.mediaSession.setActionHandler("previoustrack", skipPrev);
  navigator.mediaSession.setActionHandler("nexttrack", skipNext);
  navigator.mediaSession.setActionHandler("seekbackward", (details) => {
    el.audio.currentTime = Math.max(0, el.audio.currentTime - (details.seekOffset || 15));
  });
  navigator.mediaSession.setActionHandler("seekforward", (details) => {
    el.audio.currentTime = Math.min(el.audio.duration || Infinity, el.audio.currentTime + (details.seekOffset || 30));
  });
  navigator.mediaSession.setActionHandler("seekto", (details) => {
    if (typeof details.seekTime === "number") el.audio.currentTime = details.seekTime;
  });
}

function renderQueue() {
  if (el.queueList.children.length) {
    el.queueList.querySelector(".current")?.classList.remove("current");
    el.queueList.children[state.activeIndex]?.classList.add("current");
    return;
  }
  state.mixes.forEach((mix, idx) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `queue-item ${idx === state.activeIndex ? "current" : ""}`;
    row.innerHTML = `
      ${mix.artworkUrl ? `<img src="${mix.artworkUrl}" alt="" loading="lazy" />` : `<div class="queue-item-ph"></div>`}
      <div class="queue-item-meta">
        <div class="queue-item-title">${escapeHtml(mix.title)}</div>
        <div class="queue-item-sub">${escapeHtml(mix.artist || mix.subtitle || "DJ Mix")}</div>
      </div>
    `;
    row.addEventListener("click", () => {
      el.queueDrawer.classList.add("hidden");
      selectMix(idx, { autoplay: true, openSheet: true });
    });
    el.queueList.appendChild(row);
  });
}

function renderSearchResults(query) {
  const q = query.trim().toLowerCase();
  el.searchClearBtn.classList.toggle("hidden", !q);
  el.searchResults.innerHTML = "";

  searchIndex ??= state.mixes.map((mix, idx) => ({
    mix, idx,
    text: [mix.title, mix.artist, mix.subtitle, mix.genre, mix.description,
      ...(mix.tracklist || []).map(t => `${t.title} ${t.artist}`)].join(" ").toLowerCase(),
  }));
  const matches = q ? searchIndex.filter(entry => entry.text.includes(q)) : searchIndex;

  if (!matches.length) {
    el.searchResults.innerHTML = `<p style="color:var(--text-muted);text-align:center;padding:24px 0;">No mixes matched "${escapeHtml(query)}"</p>`;
    return;
  }

  matches.forEach(({ mix, idx }) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "search-result-row";
    row.innerHTML = `
      ${mix.artworkUrl ? `<img src="${mix.artworkUrl}" alt="" loading="lazy" />` : `<div class="search-result-placeholder"></div>`}
      <div class="search-result-meta">
        <div class="search-result-title">${escapeHtml(mix.title)}</div>
        <div class="search-result-sub">${escapeHtml(mix.artist || mix.subtitle || "DJ Mix")}</div>
      </div>
    `;
    row.addEventListener("click", () => {
      el.searchOverlay.classList.add("hidden");
      selectMix(idx, { autoplay: true, openSheet: true });
    });
    el.searchResults.appendChild(row);
  });
}

function applyVolume(vol) {
  const clamped = Math.min(1, Math.max(0, vol));
  state.volume = clamped;
  el.audio.volume = clamped;
  el.volumeFill.style.width = `${clamped * 100}%`;
  localStorage.setItem("cs_volume", String(clamped));
}

function setupScrubber() {
  const seekAtClientX = (clientX) => {
    const rect = el.scrubberBar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const mix = currentMix();
    const dur = Number.isFinite(el.audio.duration) && el.audio.duration > 0
      ? el.audio.duration
      : Number(mix?.durationSeconds || 0);
    el.scrubberFill.style.width = `${ratio * 100}%`;
    if (dur > 0) {
      const target = ratio * dur;
      el.timeElapsed.textContent = formatTime(target);
      el.timeRemaining.textContent = `-${formatTime(Math.max(0, dur - target))}`;
      return target;
    }
    return null;
  };

  el.scrubberBar.addEventListener("pointerdown", (e) => {
    state.isDraggingSeek = true;
    el.scrubberBar.classList.add("dragging");
    el.scrubberBar.setPointerCapture(e.pointerId);
    seekAtClientX(e.clientX);
  });

  el.scrubberBar.addEventListener("pointermove", (e) => {
    if (!state.isDraggingSeek) return;
    seekAtClientX(e.clientX);
  });

  const finishSeek = (e) => {
    if (!state.isDraggingSeek) return;
    const target = seekAtClientX(e.clientX);
    state.isDraggingSeek = false;
    el.scrubberBar.classList.remove("dragging");
    if (target !== null && el.audio.src) {
      el.audio.currentTime = target;
    }
  };

  el.scrubberBar.addEventListener("pointerup", finishSeek);
  el.scrubberBar.addEventListener("pointercancel", finishSeek);
}

function setupVolumeBar() {
  applyVolume(state.volume);
  const volAtX = (clientX) => {
    const rect = el.volumeBar.getBoundingClientRect();
    applyVolume((clientX - rect.left) / rect.width);
  };
  el.volumeBar.addEventListener("pointerdown", (e) => {
    state.isDraggingVolume = true;
    el.volumeBar.setPointerCapture(e.pointerId);
    volAtX(e.clientX);
  });
  el.volumeBar.addEventListener("pointermove", (e) => {
    if (state.isDraggingVolume) volAtX(e.clientX);
  });
  const endVol = () => {
    state.isDraggingVolume = false;
  };
  el.volumeBar.addEventListener("pointerup", endVol);
  el.volumeBar.addEventListener("pointercancel", endVol);
}

function setupSwipeDismiss() {
  let startY = null;
  let deltaY = 0;

  el.playerGrabberArea.addEventListener("pointerdown", (e) => {
    startY = e.clientY;
    deltaY = 0;
    el.playerSheet.style.transition = "none";
  });

  window.addEventListener("pointermove", (e) => {
    if (startY === null) return;
    deltaY = Math.max(0, e.clientY - startY);
    el.playerSheet.style.transform = `translateY(${deltaY}px)`;
  });

  const endDrag = () => {
    if (startY === null) return;
    startY = null;
    el.playerSheet.style.transition = "";
    if (deltaY > 110) {
      closePlayerSheet();
    } else {
      el.playerSheet.style.transform = "";
    }
  };

  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
}

function copyUrl(includeTime = false) {
  const mix = currentMix();
  if (!mix) return;
  const shareUrl = new URL(window.location.origin);
  shareUrl.searchParams.set("mix", mix.slug);
  if (includeTime && el.audio.currentTime > 1) {
    shareUrl.searchParams.set("t", String(Math.floor(el.audio.currentTime)));
  }
  navigator.clipboard?.writeText(shareUrl.toString()).then(
    () => showToast(includeTime ? "Timestamp link copied" : "Mix link copied"),
    () => showToast(shareUrl.toString())
  );
}

// Event Wiring
window.addEventListener("scroll", () => {
  const show = window.scrollY > 44;
  el.stickyHeader.classList.toggle("visible", show);
  el.stickyHeader.setAttribute("aria-hidden", String(!show));
});

async function openNowPlaying() {
  if (!state.mixes.length) await initialLoad;
  if (state.playerOpen || !el.lockoutOverlay.classList.contains("hidden")) return;
  if (currentMix()) {
    // Reopening the sheet must not reload audio or change playback position.
    openPlayerSheet();
  } else if (state.mixes.length) {
    selectMix(0, { autoplay: false, openSheet: true });
  } else if (!el.emptyState.classList.contains("hidden")) {
    showToast("No mixes available yet");
  } else {
    showToast("Could not load mixes. Please refresh and try again.");
  }
}

el.nowPlayingBtn.addEventListener("click", openNowPlaying);

el.dockSearchBtn.addEventListener("click", () => {
  el.searchOverlay.classList.remove("hidden");
  renderSearchResults(el.searchInput.value);
  setTimeout(() => el.searchInput.focus(), 60);
});

el.searchCancelBtn.addEventListener("click", () => el.searchOverlay.classList.add("hidden"));
el.searchInput.addEventListener("input", () => renderSearchResults(el.searchInput.value));
el.searchClearBtn.addEventListener("click", () => {
  el.searchInput.value = "";
  renderSearchResults("");
  el.searchInput.focus();
});

el.miniPlayer.addEventListener("click", (e) => {
  if (e.target.closest("#miniPlayBtn")) return;
  openNowPlaying();
});

el.miniPlayer.addEventListener("keydown", (e) => {
  if (e.target !== el.miniPlayer || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  openNowPlaying();
});

el.miniPlayBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  togglePlayPause();
});

el.playerGrabberBtn.addEventListener("click", closePlayerSheet);
el.playPauseBtn.addEventListener("click", togglePlayPause);
el.prevBtn.addEventListener("click", skipPrev);
el.nextBtn.addEventListener("click", skipNext);
el.favoriteBtn.addEventListener("click", toggleFavorite);
el.downloadMixBtn.addEventListener("click", downloadCurrentMix);
el.compactDownloadBtn.addEventListener("click", downloadCurrentMix);
el.notesToggleBtn.addEventListener("click", () => toggleNotesMode());

el.airplayBtn.addEventListener("click", async () => {
  if (typeof el.audio.webkitShowPlaybackTargetPicker === "function") {
    el.audio.webkitShowPlaybackTargetPicker();
    return;
  }
  const mix = currentMix();
  if (mix && navigator.share) {
    try {
      await navigator.share({
        title: mix.title,
        text: `${mix.title} — ${mix.artist || "CloudSound"}`,
        url: `${window.location.origin}/?mix=${encodeURIComponent(mix.slug)}`,
      });
      return;
    } catch {
      // cancelled
    }
  }
  copyUrl(false);
});

el.queueBtn.addEventListener("click", () => {
  renderQueue();
  el.queueDrawer.classList.remove("hidden");
});
el.queueBackdrop.addEventListener("click", () => el.queueDrawer.classList.add("hidden"));
el.queueCloseBtn.addEventListener("click", () => el.queueDrawer.classList.add("hidden"));

const openMoreMenu = () => {
  const mix = currentMix();
  el.moreMenuHeader.textContent = mix ? `${mix.title} — ${mix.artist || "CloudSound"}` : "CloudSound";
  el.moreMenuDrawer.classList.remove("hidden");
};
el.playerMoreBtn.addEventListener("click", openMoreMenu);
el.compactMoreBtn.addEventListener("click", openMoreMenu);
el.moreMenuBackdrop.addEventListener("click", () => el.moreMenuDrawer.classList.add("hidden"));
el.moreMenuCancelBtn.addEventListener("click", () => el.moreMenuDrawer.classList.add("hidden"));
el.downloadFromMenuBtn.addEventListener("click", () => {
  el.moreMenuDrawer.classList.add("hidden");
  downloadCurrentMix();
});
el.copyMixLinkBtn.addEventListener("click", () => {
  el.moreMenuDrawer.classList.add("hidden");
  copyUrl(false);
});
el.copyTimestampLinkBtn.addEventListener("click", () => {
  el.moreMenuDrawer.classList.add("hidden");
  copyUrl(true);
});
el.openNotesFromMenuBtn.addEventListener("click", () => {
  el.moreMenuDrawer.classList.add("hidden");
  toggleNotesMode(true);
});
el.cycleThemeFromMenuBtn?.addEventListener("click", cycleTheme);
el.themeToggleBtn?.addEventListener("click", cycleTheme);
el.stickyThemeBtn?.addEventListener("click", cycleTheme);
colorSchemeQuery?.addEventListener("change", () => {
  if (getThemePref() === "auto") applyTheme("auto");
});

el.lockoutRetryBtn.addEventListener("click", checkStatusAndLoad);

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!el.moreMenuDrawer.classList.contains("hidden")) el.moreMenuDrawer.classList.add("hidden");
    else if (!el.queueDrawer.classList.contains("hidden")) el.queueDrawer.classList.add("hidden");
    else if (!el.searchOverlay.classList.contains("hidden")) el.searchOverlay.classList.add("hidden");
    else if (state.playerOpen) closePlayerSheet();
  } else if (e.code === "Space" && !e.defaultPrevented && !e.target.closest("button, input")) {
    e.preventDefault();
    togglePlayPause();
  }
});

// Audio Element Events
el.audio.addEventListener("play", () => {
  state.isPlaying = true;
  updatePlayIcons();
  const mix = currentMix();
  if (mix && state.playReportedForId !== mix.id) {
    state.playReportedForId = mix.id;
    fetch(`/api/mixes/${mix.id}/play`, { method: "POST" }).catch(() => {});
  }
});

el.audio.addEventListener("pause", () => {
  state.isPlaying = false;
  state.isBuffering = false;
  updatePlayIcons();
});

el.audio.addEventListener("waiting", () => {
  state.isBuffering = true;
  updatePlayIcons();
});

el.audio.addEventListener("playing", () => {
  state.isBuffering = false;
  state.isPlaying = true;
  updatePlayIcons();
});

el.audio.addEventListener("loadedmetadata", () => {
  renderScrubberChapters(currentMix());
  updateTimelineUI();
});

el.audio.addEventListener("timeupdate", updateTimelineUI);

el.audio.addEventListener("ended", () => {
  if (state.mixes.length > 1) {
    const nextIdx = (state.activeIndex + 1) % state.mixes.length;
    selectMix(nextIdx, { autoplay: true, openSheet: state.playerOpen });
  } else {
    state.isPlaying = false;
    updatePlayIcons();
  }
});

el.audio.addEventListener("error", async () => {
  state.isBuffering = false;
  state.isPlaying = false;
  updatePlayIcons();

  const mix = currentMix();
  const resumeTime = Number.isFinite(el.audio.currentTime) ? el.audio.currentTime : 0;

  try {
    const res = await fetch("/api/status");
    const status = await res.json();
    if (status.playbackLocked) {
      showLockout(status);
      return;
    }
  } catch {
    // ignore
  }

  // Try refreshing a signed stream token once in case a cached token expired
  if (mix && mix.hasAudio && state.streamTokenRefreshedForId !== mix.id) {
    state.streamTokenRefreshedForId = mix.id;
    try {
      const tokRes = await fetch(`/api/mixes/${mix.id}/stream-token`, { method: "POST" });
      if (tokRes.ok) {
        const tokData = await tokRes.json();
        if (tokData.audioUrl) {
          mix.audioUrl = tokData.audioUrl;
          el.audio.src = tokData.audioUrl;
          el.audio.load();
          if (resumeTime > 0) {
            const seekAfterLoad = () => {
              el.audio.currentTime = resumeTime;
              el.audio.removeEventListener("loadedmetadata", seekAfterLoad);
            };
            el.audio.addEventListener("loadedmetadata", seekAfterLoad);
          }
          el.audio.play().catch(() => {});
          return;
        }
      }
    } catch {
      // fall through to toast
    }
  }

  showToast("Unable to stream audio");
});

// Init
applyTheme(getThemePref());
setupScrubber();
setupVolumeBar();
setupSwipeDismiss();
const initialLoad = checkStatusAndLoad();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
