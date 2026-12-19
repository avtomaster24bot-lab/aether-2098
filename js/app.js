import { fetchPublicData, submitPublicRequest, sendTrackEvent } from "./api.js?v=20261219c";
import { AetherAudioEngine, AMBIENT_SOUNDS } from "./audio-engine.js?v=20261219c";
import { FirefliesCanvas } from "./fireflies.js?v=20261219c";
import { AetherVoiceAI } from "./voice-ai.js?v=20261219c";
import { AetherAdmin } from "./admin.js?v=20261219c";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

const state = {
  projects: [],
  albums: [],
  volumes: [],
  tracks: [],
  orderPackages: [],
  settings: {},
  favorites: new Set(JSON.parse(localStorage.getItem("aether_favorites_v1") || localStorage.getItem("aether_favs") || "[]")),
  queue: [],
  currentIndex: -1,
  currentTrack: null,
  loopProject: true,
  collapsedVolumes: new Set(),
  searchQuery: "",
};

// ==================== AUDIOBOOKS HELPERS ====================
const isBook = (p) => Boolean(p && p.section === "audiobook");
function projectOfAlbum(albumId) {
  const alb = state.albums.find((x) => x.id === albumId);
  return alb ? state.projects.find((p) => p.id === alb.project_id) : null;
}
function projectOfTrack(tr) { return tr ? projectOfAlbum(tr.album_id) : null; }
const sectionProjects = (section) => state.projects.filter((p) => ((p.section || "music") === section));
function albumIdsOfProjects(projects) {
  const ids = new Set(projects.map((p) => p.id));
  return new Set(state.albums.filter((al) => ids.has(al.project_id)).map((al) => al.id));
}
const BM_KEY = "aether_book_bookmarks";
function readBookmarks() { try { return JSON.parse(localStorage.getItem(BM_KEY) || "{}") || {}; } catch { return {}; } }
function getBookmark(projectId) { return readBookmarks()[projectId] || null; }
let lastBookmarkSave = 0;
function saveBookmark(force = false) {
  const tr = state.currentTrack;
  const proj = projectOfTrack(tr);
  if (!proj || !isBook(proj)) return;
  const now = Date.now();
  if (!force && now - lastBookmarkSave < 4000) return;
  lastBookmarkSave = now;
  const all = readBookmarks();
  all[proj.id] = { trackId: tr.id, time: Math.floor(audioEl.currentTime || 0), title: tr.title, number: tr.track_number || 0, updated: now };
  try { localStorage.setItem(BM_KEY, JSON.stringify(all)); } catch {}
}
function resumeBookmark(proj) {
  const bm = getBookmark(proj.id);
  if (!bm) return;
  const tr = state.tracks.find((t) => t.id === bm.trackId);
  if (!tr) return;
  const queue = buildProjectQueue(proj.id);
  if (state.currentTrack?.id !== tr.id) playTrackById(tr.id, queue);
  const seek = () => { try { audioEl.currentTime = bm.time || 0; } catch {} };
  if (audioEl.readyState >= 1) seek();
  else audioEl.addEventListener("loadedmetadata", seek, { once: true });
  if (audioEl.paused) audioEl.play().catch(() => {});
  showToast("Продолжаем с места остановки ▶");
}
function bookmarkButtonHtml(proj) {
  const bm = getBookmark(proj.id);
  if (!bm) return "";
  const tr = state.tracks.find((t) => t.id === bm.trackId);
  if (!tr) return "";
  const label = tr.title;
  return '<button type="button" class="btn-neon btn-bookmark" id="resumeBookmarkBtn">▶ Продолжить с места остановки (' + esc(label) + ' · ' + fmtTime(bm.time) + ')</button>';
}

const mainShell = document.getElementById("mainShell");
const audioEl = document.getElementById("mainAudio");
const videoEl = document.getElementById("stageVideo");
const canvasEl = document.getElementById("visualizerCanvas");
const firefliesEl = document.getElementById("firefliesCanvas");

// Anti-download: disable context menu on media
[audioEl, videoEl, canvasEl].forEach((el) => {
  el.addEventListener("contextmenu", (e) => e.preventDefault());
});

const engine = new AetherAudioEngine(audioEl, videoEl, canvasEl);
new FirefliesCanvas(firefliesEl, () => engine.currentEnergy);

function showToast(msg, isErr = false) {
  const stack = document.getElementById("toastStack");
  const d = document.createElement("div");
  d.className = "toast" + (isErr ? " err" : "");
  d.textContent = msg;
  stack.appendChild(d);
  setTimeout(() => d.remove(), 4200);
}

// ==================== 14-SOUND AMBIENT MIXER UI ====================
function renderAmbientMixerUI() {
  const grid = document.getElementById("ambientGrid");
  if (!grid) return;
  grid.innerHTML = AMBIENT_SOUNDS.map((s) => `
    <div class="amb-tile" data-amb-tile="${s.id}">
      <div class="amb-tile-top">
        <button type="button" class="amb-toggle-btn" data-amb-toggle="${s.id}">
          <span>${s.icon}</span>
          <span>${s.name}</span>
        </button>
        <span class="amb-pct" data-amb-pct="${s.id}">0%</span>
      </div>
      <div style="font-size:0.72rem;color:var(--muted);margin-top:-4px;">${s.desc}</div>
      <input type="range" min="0" max="100" value="0" data-ambient="${s.id}" />
    </div>
  `).join("");

  grid.querySelectorAll("input[data-ambient]").forEach((inp) => {
    inp.addEventListener("input", () => setAmbientLevelUI(inp.dataset.ambient, Number(inp.value)));
  });
  grid.querySelectorAll("[data-amb-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.ambToggle;
      const cur = engine.ambientLevels[id] || 0;
      setAmbientLevelUI(id, cur > 0 ? 0 : 60);
    });
  });

  document.getElementById("ambientMasterSlider")?.addEventListener("input", (e) => {
    engine.setAmbientMaster(Number(e.target.value));
  });
  document.getElementById("ambientResetBtn")?.addEventListener("click", () => {
    engine.resetAllAmbient();
    AMBIENT_SOUNDS.forEach((s) => setAmbientLevelUI(s.id, 0, false));
    showToast("Все звуки природы и глюкофоны отключены");
  });
}

function setAmbientLevelUI(id, pct, applyEngine = true) {
  const val = Math.max(0, Math.min(100, Number(pct) || 0));
  if (applyEngine) engine.setAmbient(id, val);
  const inp = document.querySelector(`input[data-ambient="${id}"]`);
  if (inp) inp.value = String(val);
  const pctEl = document.querySelector(`[data-amb-pct="${id}"]`);
  if (pctEl) pctEl.textContent = `${val}%`;
  const tile = document.querySelector(`[data-amb-tile="${id}"]`);
  if (tile) tile.classList.toggle("active", val > 0);
}


// ==================== ATMOSPHERE PRESETS (BUILT-IN & CUSTOM) ====================
const AMBIENT_PRESETS_KEY = "aether_ambient_presets_v1";
const BUILTIN_AMBIENT_PRESETS = [
  { id: "road", label: "🚗 В дорогу", levels: { rain_light: 35, vinyl: 40, gluco_dawn: 28 } },
  { id: "sleep", label: "🌙 Глубокий сон", levels: { sea: 50, night_forest: 40, drone: 32, gluco_space: 25 } },
  { id: "focus", label: "✨ Фокус и практика", levels: { river: 42, tibetan_bowl: 35, gluco_space: 45 } },
  { id: "campfire", label: "🔥 У костра", levels: { fireplace: 58, night_forest: 36, birds: 24, brook: 22 } },
];
let activeAmbientPresetId = null;
let showSavePresetForm = false;

function readCustomAmbientPresets() {
  try { return JSON.parse(localStorage.getItem(AMBIENT_PRESETS_KEY) || "[]"); } catch { return []; }
}
function writeCustomAmbientPresets(list) {
  try { localStorage.setItem(AMBIENT_PRESETS_KEY, JSON.stringify(list)); } catch {}
}

function applyAmbientPreset(preset) {
  engine.resetAllAmbient();
  AMBIENT_SOUNDS.forEach((s) => setAmbientLevelUI(s.id, 0, false));
  if (typeof preset.master === "number") {
    const ms = document.getElementById("ambientMasterSlider");
    if (ms) ms.value = String(preset.master);
    engine.setAmbientMaster(preset.master);
  }
  Object.entries(preset.levels || {}).forEach(([id, val]) => {
    setAmbientLevelUI(id, Number(val) || 0, true);
  });
  activeAmbientPresetId = preset.id;
  renderAmbientPresetsUI();
  showToast("Пресет атмосферы: " + preset.label);
}

function renderAmbientPresetsUI() {
  const bar = document.getElementById("ambientPresetsBar");
  if (!bar) return;
  const custom = readCustomAmbientPresets();
  bar.innerHTML = `
    <div class="amb-presets-row">
      ${BUILTIN_AMBIENT_PRESETS.map((pr) => `
        <button type="button" class="amb-preset-btn ${activeAmbientPresetId === pr.id ? "active" : ""}" data-preset-builtin="${pr.id}">${esc(pr.label)}</button>
      `).join("")}
      ${custom.map((pr) => `
        <span class="amb-preset-custom">
          <button type="button" class="amb-preset-btn ${activeAmbientPresetId === pr.id ? "active" : ""}" data-preset-custom="${esc(pr.id)}">⭐ ${esc(pr.label)}</button>
          <button type="button" class="amb-preset-del" data-preset-del="${esc(pr.id)}" title="Удалить пресет">×</button>
        </span>
      `).join("")}
      <button type="button" class="amb-preset-btn amb-preset-save-btn" id="toggleSavePresetBtn">💾 Сохранить мой пресет</button>
    </div>
    ${showSavePresetForm ? `
      <div class="amb-save-form" id="ambSaveForm">
        <input type="text" id="ambPresetNameInput" maxlength="36" placeholder="Название пресета (напр. Ночной тракт)" />
        <button type="button" class="btn-neon btn-sm btn-primary" id="ambSaveConfirmBtn">Сохранить</button>
        <button type="button" class="btn-neon btn-sm btn-ghost" id="ambSaveCancelBtn">Отмена</button>
      </div>
    ` : ""}
  `;

  bar.querySelectorAll("[data-preset-builtin]").forEach((b) => b.addEventListener("click", () => {
    const pr = BUILTIN_AMBIENT_PRESETS.find((x) => x.id === b.dataset.presetBuiltin);
    if (pr) applyAmbientPreset(pr);
  }));
  bar.querySelectorAll("[data-preset-custom]").forEach((b) => b.addEventListener("click", () => {
    const pr = readCustomAmbientPresets().find((x) => x.id === b.dataset.presetCustom);
    if (pr) applyAmbientPreset(pr);
  }));
  bar.querySelectorAll("[data-preset-del]").forEach((b) => b.addEventListener("click", () => {
    const next = readCustomAmbientPresets().filter((x) => x.id !== b.dataset.presetDel);
    writeCustomAmbientPresets(next);
    if (activeAmbientPresetId === b.dataset.presetDel) activeAmbientPresetId = null;
    renderAmbientPresetsUI();
    showToast("Пресет удалён");
  }));
  bar.querySelector("#toggleSavePresetBtn")?.addEventListener("click", () => {
    showSavePresetForm = !showSavePresetForm;
    renderAmbientPresetsUI();
    if (showSavePresetForm) setTimeout(() => document.getElementById("ambPresetNameInput")?.focus(), 40);
  });
  bar.querySelector("#ambSaveCancelBtn")?.addEventListener("click", () => {
    showSavePresetForm = false;
    renderAmbientPresetsUI();
  });
  bar.querySelector("#ambSaveConfirmBtn")?.addEventListener("click", () => {
    const name = (document.getElementById("ambPresetNameInput")?.value || "").trim();
    if (!name) { showToast("Введите название пресета", true); return; }
    const levels = {};
    AMBIENT_SOUNDS.forEach((s) => {
      const v = Number(engine.ambientLevels[s.id] || 0);
      if (v > 0) levels[s.id] = v;
    });
    if (!Object.keys(levels).length) {
      showToast("Сначала включите хотя бы один звук в микшере", true);
      return;
    }
    const master = Number(document.getElementById("ambientMasterSlider")?.value || 80);
    const list = readCustomAmbientPresets();
    const id = "custom_" + Date.now().toString(36);
    list.push({ id, label: name, levels, master });
    writeCustomAmbientPresets(list);
    activeAmbientPresetId = id;
    showSavePresetForm = false;
    renderAmbientPresetsUI();
    showToast("Пресет «" + name + "» сохранён!");
  });
}

renderAmbientMixerUI();
renderAmbientPresetsUI();


const voiceAI = new AetherVoiceAI({
  onToast: showToast,
  onPlay: () => {
    const playable = state.tracks.filter((t) => t.audio_url || t.video_url);
    if (!state.currentTrack && playable.length) playTrackById(playable[0].id);
    else togglePlayPause(true);
  },
  onPause: () => togglePlayPause(false),
  onNext: () => playNext(),
  onPrev: () => playPrev(),
  on8D: (v) => setSpatial8D(v),
  onToggle8D: () => setSpatial8D(!engine.spatial8D),
  onAmbient: (kind, pct) => setAmbientLevelUI(kind, pct),
  onClearAmbient: () => {
    engine.resetAllAmbient();
    AMBIENT_SOUNDS.forEach((s) => setAmbientLevelUI(s.id, 0, false));
  },
  onSleepTimer: (m) => {
    const sel = document.getElementById("sleepTimerSelect");
    if (sel) sel.value = String(m);
    applySleepTimer(m);
  },
  onOpenStage: () => openStage(false),
  onOpenAmbient: () => openStage(true),
  onSearch: (q) => {
    state.searchQuery = q;
    const inp = document.getElementById("globalSearchInput");
    if (inp) inp.value = q;
    renderCurrentRoute();
  },
});

const adminPanel = new AetherAdmin({
  onDataChanged: async () => { await loadData(); },
  onToast: showToast,
});

function applyTheme(accent, secondary) {
  const a = accent || "#e8c088";
  const b = secondary || "#b87333";
  document.documentElement.style.setProperty("--accent", a);
  document.documentElement.style.setProperty("--accent-2", b);
  engine.setTheme(a, b);
}

function syncFavBadge() {
  const el = document.getElementById("favCountBadge");
  if (el) el.textContent = String(state.favorites.size);
  const pFav = document.getElementById("playerFavBtn");
  if (pFav && state.currentTrack) {
    const isFav = state.favorites.has(state.currentTrack.id);
    pFav.classList.toggle("active", isFav);
    pFav.textContent = isFav ? "♥" : "♡";
  }
}

function toggleFavorite(trackId) {
  if (state.favorites.has(trackId)) {
    state.favorites.delete(trackId);
    showToast("Удалено из избранного");
  } else {
    state.favorites.add(trackId);
    sendTrackEvent(trackId, "like");
    showToast("Добавлено в избранное ♥");
  }
  localStorage.setItem("aether_favorites_v1", JSON.stringify(Array.from(state.favorites)));
  syncFavBadge();
  renderCurrentRoute();
}

// ==================== SEAMLESS WHOLE-PROJECT CONTINUOUS QUEUE ====================
function buildProjectQueue(projectId) {
  const projAlbums = state.albums
    .filter((a) => a.project_id === projectId)
    .sort((a, b) => (a.sort_order - b.sort_order) || a.created_at.localeCompare(b.created_at));

  const ordered = [];
  for (const alb of projAlbums) {
    const albTracks = state.tracks.filter((t) => t.album_id === alb.id && (t.audio_url || t.video_url));
    if (alb.use_volumes) {
      const vols = state.volumes
        .filter((v) => v.album_id === alb.id)
        .sort((a, b) => (a.volume_number - b.volume_number) || (a.sort_order - b.sort_order));
      for (const v of vols) {
        const vTracks = albTracks
          .filter((t) => t.volume_id === v.id)
          .sort((a, b) => (a.track_number - b.track_number) || a.created_at.localeCompare(b.created_at));
        ordered.push(...vTracks);
      }
      // Also include any tracks without volume_id at the end of album
      const loose = albTracks
        .filter((t) => !t.volume_id)
        .sort((a, b) => (a.track_number - b.track_number) || a.created_at.localeCompare(b.created_at));
      ordered.push(...loose);
    } else {
      albTracks.sort((a, b) => (a.track_number - b.track_number) || a.created_at.localeCompare(b.created_at));
      ordered.push(...albTracks);
    }
  }
  return ordered;
}


// ==================== MEDIA SESSION API (LOCK-SCREEN CONTROLS) ====================
const APP_ICON_192 = new URL("./icons/icon-192.png", location.href).href;
const APP_ICON_512 = new URL("./icons/icon-512.png", location.href).href;

function updateMediaSession(track, project, album, volume) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined" || !track) return;
  try {
    const rawCover = String(track.cover_url || album?.cover_url || project?.cover_url || "").trim();
    const artwork = [];
    if (/^https?:\/\//i.test(rawCover)) {
      artwork.push({ src: rawCover, sizes: "512x512", type: "image/jpeg" });
    }
    artwork.push({ src: APP_ICON_512, sizes: "512x512", type: "image/png" });
    artwork.push({ src: APP_ICON_192, sizes: "192x192", type: "image/png" });
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || "AETHER // 2098",
      artist: track.artist || "AETHER // 2098",
      album: [project?.title, volume?.title || album?.title].filter(Boolean).join(" · ") || "AETHER // 2098",
      artwork,
    });
  } catch {}
}

function syncMediaSessionPosition() {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  try {
    const dur = Number(audioEl.duration);
    if (!Number.isFinite(dur) || dur <= 0) return;
    const pos = Math.max(0, Math.min(dur, Number(audioEl.currentTime) || 0));
    navigator.mediaSession.setPositionState({
      duration: dur,
      playbackRate: Number(audioEl.playbackRate) || 1,
      position: pos,
    });
  } catch {}
}

function initMediaSessionHandlers() {
  if (!("mediaSession" in navigator)) return;
  const setH = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch {} };
  setH("play", () => togglePlayPause(true));
  setH("pause", () => togglePlayPause(false));
  setH("previoustrack", () => playPrev());
  setH("nexttrack", () => playNext(false));
  setH("seekbackward", (d) => {
    const step = Number(d?.seekOffset) || 15;
    audioEl.currentTime = Math.max(0, (audioEl.currentTime || 0) - step);
    syncMediaSessionPosition();
  });
  setH("seekforward", (d) => {
    const step = Number(d?.seekOffset) || 15;
    const limit = getPreviewLimit(state.currentTrack);
    const target = Math.min(audioEl.duration || Infinity, (audioEl.currentTime || 0) + step);
    if (limit > 0 && target >= limit) {
      triggerPreviewLimit(state.currentTrack, limit);
      return;
    }
    audioEl.currentTime = target;
    syncMediaSessionPosition();
  });
  setH("seekto", (d) => {
    if (typeof d?.seekTime !== "number") return;
    const limit = getPreviewLimit(state.currentTrack);
    if (limit > 0 && d.seekTime >= limit) {
      triggerPreviewLimit(state.currentTrack, limit);
      return;
    }
    audioEl.currentTime = Math.max(0, d.seekTime);
    syncMediaSessionPosition();
  });
}
initMediaSessionHandlers();

// ==================== PREVIEW MODE (OPTIONAL PAID PREVIEW) ====================
let previewModalShownFor = null;
let previewModalTrack = null;

function getPreviewLimit(track) {
  const n = Number(track?.preview_seconds || 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function openPreviewEndModal(track) {
  if (!track) return;
  previewModalTrack = track;
  const album = state.albums.find((a) => a.id === track.album_id);
  const project = album ? state.projects.find((p) => p.id === album.project_id) : null;
  const limit = getPreviewLimit(track);
  const info = document.getElementById("previewModalInfo");
  if (info) {
    info.innerHTML = `
      <div><strong>${esc(track.title)}</strong></div>
      <div style="color:var(--accent);font-family:var(--font-mono);margin-top:4px;">Превью: ${limit} сек · Полная версия: ${esc(track.price_label || "3$")}</div>
      ${project ? `<div style="font-size:0.78rem;color:var(--muted);margin-top:3px;">${esc(project.title)}</div>` : ""}
    `;
  }
  const albBtn = document.getElementById("previewBuyAlbumBtn");
  if (albBtn) {
    if (album) {
      albBtn.classList.remove("hidden");
      albBtn.textContent = "💿 Купить альбом · " + (album.price_label || "30$");
    } else {
      albBtn.classList.add("hidden");
    }
  }
  document.getElementById("previewEndModal")?.classList.remove("hidden");
}

function closePreviewEndModal() {
  document.getElementById("previewEndModal")?.classList.add("hidden");
}

function triggerPreviewLimit(track, limit) {
  if (!track || !limit) return;
  audioEl.pause();
  if (videoEl.src) videoEl.pause();
  try { audioEl.currentTime = limit; } catch {}
  if (previewModalShownFor !== track.id) {
    previewModalShownFor = track.id;
    openPreviewEndModal(track);
  }
}

document.getElementById("previewModalClose")?.addEventListener("click", closePreviewEndModal);
document.getElementById("previewEndModal")?.addEventListener("click", (e) => { if (e.target.id === "previewEndModal") closePreviewEndModal(); });
document.getElementById("previewBuyTrackBtn")?.addEventListener("click", () => {
  const tr = previewModalTrack;
  closePreviewEndModal();
  if (!tr) return;
  openRequestModal({
    type: "download_track",
    itemId: tr.id,
    title: (isBook(projectOfTrack(tr)) ? "Глава: " : "Трек: ") + tr.title,
    listedPrice: tr.price_label || "3$",
    allowCustomPrice: true,
  });
});
document.getElementById("previewBuyAlbumBtn")?.addEventListener("click", () => {
  const tr = previewModalTrack;
  closePreviewEndModal();
  const alb = tr ? state.albums.find((a) => a.id === tr.album_id) : null;
  if (!alb) return;
  openRequestModal({
    type: "buy_album",
    itemId: alb.id,
    title: "Альбом: " + alb.title,
    listedPrice: alb.price_label || "30$",
    allowCustomPrice: alb.allow_custom_price !== false,
  });
});
document.getElementById("previewReplayBtn")?.addEventListener("click", () => {
  const tr = previewModalTrack;
  closePreviewEndModal();
  if (!tr) return;
  previewModalShownFor = null;
  audioEl.currentTime = 0;
  if (videoEl.src) videoEl.currentTime = 0;
  audioEl.play().catch(() => {});
});

function prepareTrackInPlayer(track) {
  if (!track) return;
  const src = track.audio_url || track.video_url;
  const album = state.albums.find((a) => a.id === track.album_id);
  const project = album ? state.projects.find((p) => p.id === album.project_id) : null;
  const volume = track.volume_id ? state.volumes.find((v) => v.id === track.volume_id) : null;
  const list = album ? buildProjectQueue(album.project_id) : state.tracks.filter((t) => t.audio_url || t.video_url);
  const idx = list.findIndex((t) => t.id === track.id);
  if (idx >= 0) { state.queue = list; state.currentIndex = idx; }
  state.currentTrack = track;
  previewModalShownFor = null;
  if (src && audioEl.src !== src) { audioEl.src = src; }
  document.getElementById("playerTitle").textContent = track.title;
  document.getElementById("playerArtist").textContent = [track.artist || "AETHER // 2098", volume ? volume.title : album?.title || ""].filter(Boolean).join(" · ");
  const cover = track.cover_url || album?.cover_url || project?.cover_url;
  document.getElementById("playerCover").innerHTML = cover ? `<img src="${esc(cover)}" alt="" />` : `<span class="cover-glyph">◈</span>`;
  document.getElementById("playerDownloadBtn").textContent = `⬇ ${isBook(project) ? "Скачать главу" : "Скачать"} · ${track.price_label || "3$"}`;
  syncFavBadge();
  updateMediaSession(track, project, album, volume);
  syncPlayingHighlights();
}

function playTrackById(trackId, customQueue = null) {
  const target = state.tracks.find((t) => t.id === trackId);
  if (!target) return;
  const src = target.audio_url || target.video_url;
  if (!src) {
    showToast("Для этого трека ещё не загружен MP3 — добавьте его в Админке", true);
    return;
  }

  let list = customQueue;
  if (!list || !list.length) {
    const alb = state.albums.find((a) => a.id === target.album_id);
    if (alb) {
      list = buildProjectQueue(alb.project_id);
    } else {
      list = state.tracks.filter((t) => t.audio_url || t.video_url);
    }
  }
  const idx = list.findIndex((t) => t.id === trackId);
  if (idx < 0) return;

  state.queue = list;
  state.currentIndex = idx;
  const track = list[idx];
  state.currentTrack = track;

  const album = state.albums.find((a) => a.id === track.album_id);
  const project = album ? state.projects.find((p) => p.id === album.project_id) : null;
  const volume = track.volume_id ? state.volumes.find((v) => v.id === track.volume_id) : null;

  if (project) applyTheme(project.accent_color, project.secondary_color);

  // Automatically switch active Volume tab if playback crossed into another Volume!
  if (album && track.volume_id && state.collapsedVolumes.has(track.volume_id)) {
    state.collapsedVolumes.delete(track.volume_id);
    const hash = (location.hash || "").replace(/^#/, "");
    if (hash.startsWith("project/") || hash.startsWith("album/") || hash.startsWith("track/")) {
      renderCurrentRoute();
    }
  }

  engine.ensureContext();
  audioEl.src = src;
  audioEl.playbackRate = Number(document.getElementById("speedSelect")?.value || 1);
  audioEl.play().catch(() => {});

  if (track.media_type === "video" && track.video_url) {
    videoEl.src = track.video_url;
    videoEl.muted = true;
    videoEl.currentTime = 0;
    videoEl.play().catch(() => {});
    setVizMode("video");
    openStage(false);
  } else {
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.load();
    if (engine.vizMode === "video") setVizMode("nebula");
  }

  // Update player UI
  document.getElementById("playerTitle").textContent = track.title;
  document.getElementById("playerArtist").textContent = [
    track.artist || "AETHER // 2098",
    volume ? volume.title : album?.title || "",
  ].filter(Boolean).join(" · ");
  document.getElementById("stageTrackTitle").textContent = track.title;
  document.getElementById("stageTrackSub").textContent = [project?.title, volume?.title || album?.title].filter(Boolean).join(" · ");
  const cover = track.cover_url || album?.cover_url || project?.cover_url;
  document.getElementById("playerCover").innerHTML = cover
    ? `<img src="${esc(cover)}" alt="" />`
    : `<span class="cover-glyph">◈</span>`;
  document.getElementById("playerDownloadBtn").textContent = `⬇ ${isBook(project) ? "Скачать главу" : "Скачать"} · ${track.price_label || "3$"}`;

  previewModalShownFor = null;
  syncFavBadge();
  updateMediaSession(track, project, album, volume);
  sendTrackEvent(track.id, "play").then((r) => {
    if (r?.plays_count) track.plays_count = r.plays_count;
  });

  syncPlayingHighlights();
}

function syncPlayingHighlights() {
  const cur = state.currentTrack;
  document.querySelectorAll(".track-row").forEach((r) => {
    const on = Boolean(cur && r.dataset.trackId === cur.id);
    r.classList.toggle("playing", on);
    const btn = r.querySelector(".track-play-btn");
    if (btn) btn.textContent = on && !audioEl.paused ? "⏸" : "▶";
  });
  document.querySelectorAll("[data-vol-section]").forEach((s) => {
    const on = Boolean(cur && cur.volume_id && s.dataset.volSection === cur.volume_id);
    s.classList.toggle("now-playing", on);
    const title = s.querySelector(".vol-section-title");
    if (title) {
      const base = title.textContent.replace(/^🔊 /, "");
      title.textContent = (on ? "🔊 " : "") + base;
    }
  });
}

function togglePlayPause(forcePlay) {
  if (!state.currentTrack) {
    const playable = state.tracks.filter((t) => t.audio_url || t.video_url);
    if (playable.length) playTrackById(playable[0].id);
    return;
  }
  engine.ensureContext();
  const shouldPlay = typeof forcePlay === "boolean" ? forcePlay : audioEl.paused;
  if (shouldPlay) {
    audioEl.play().catch(() => {});
    if (videoEl.src) {
      videoEl.currentTime = audioEl.currentTime;
      videoEl.play().catch(() => {});
    }
  } else {
    audioEl.pause();
    if (videoEl.src) videoEl.pause();
  }
}

function playNext(fromAutoEnd = false) {
  if (!state.queue.length) return;
  const next = state.currentIndex + 1;
  if (next >= state.queue.length) {
    if (state.loopProject || !fromAutoEnd) {
      playTrackById(state.queue[0].id, state.queue);
    }
    return;
  }
  playTrackById(state.queue[next].id, state.queue);
}

function playPrev() {
  if (!state.queue.length) return;
  const prev = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
  playTrackById(state.queue[prev].id, state.queue);
}

audioEl.addEventListener("play", () => {
  document.getElementById("playPauseBtn").textContent = "⏸";
  if ("mediaSession" in navigator) { try { navigator.mediaSession.playbackState = "playing"; } catch {} }
  syncMediaSessionPosition();
  syncPlayingHighlights();
});
audioEl.addEventListener("pause", () => {
  document.getElementById("playPauseBtn").textContent = "▶";
  if ("mediaSession" in navigator) { try { navigator.mediaSession.playbackState = "paused"; } catch {} }
  syncMediaSessionPosition();
  syncPlayingHighlights();
  saveBookmark(true);
});
audioEl.addEventListener("loadedmetadata", syncMediaSessionPosition);
audioEl.addEventListener("seeked", syncMediaSessionPosition);
audioEl.addEventListener("ratechange", syncMediaSessionPosition);
audioEl.addEventListener("ended", () => { saveBookmark(true); playNext(true); });
audioEl.addEventListener("timeupdate", () => {
  const cur = audioEl.currentTime || 0;
  const dur = audioEl.duration || state.currentTrack?.duration_sec || 0;
  const limit = getPreviewLimit(state.currentTrack);
  if (limit > 0 && cur >= limit) {
    triggerPreviewLimit(state.currentTrack, limit);
    return;
  }
  if (limit > 0 && cur < limit - 1 && previewModalShownFor === state.currentTrack?.id) {
    previewModalShownFor = null;
  }
  document.getElementById("playerTime").textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
  const pct = dur > 0 ? (cur / dur) * 100 : 0;
  document.getElementById("playerProgressFill").style.width = `${pct}%`;
  if (videoEl.src && Math.abs(videoEl.currentTime - cur) > 0.45) videoEl.currentTime = cur;
  if (!audioEl.paused) saveBookmark(false);
});
window.addEventListener("pagehide", () => saveBookmark(true));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveBookmark(true); });

document.getElementById("playPauseBtn").addEventListener("click", () => togglePlayPause());
document.getElementById("nextBtn").addEventListener("click", () => playNext(false));
document.getElementById("prevBtn").addEventListener("click", () => playPrev());
document.getElementById("playerFavBtn").addEventListener("click", () => { if (state.currentTrack) toggleFavorite(state.currentTrack.id); });
document.getElementById("volumeSlider").addEventListener("input", (e) => { audioEl.volume = Number(e.target.value); });
document.getElementById("playerProgressWrap").addEventListener("click", (e) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  if (audioEl.duration) {
    const target = ratio * audioEl.duration;
    const limit = getPreviewLimit(state.currentTrack);
    if (limit > 0 && target >= limit) {
      triggerPreviewLimit(state.currentTrack, limit);
      return;
    }
    audioEl.currentTime = target;
    if (videoEl.src) videoEl.currentTime = audioEl.currentTime;
    syncMediaSessionPosition();
  }
});
document.getElementById("autoplayLoopBtn")?.addEventListener("click", (e) => {
  state.loopProject = !state.loopProject;
  e.currentTarget.classList.toggle("active", state.loopProject);
  e.currentTarget.textContent = state.loopProject ? "↻ Автопереход: ВКЛ" : "↻ Повтор проекта: ВЫКЛ";
  showToast(state.loopProject ? "Непрерывное проигрывание по кругу включено" : "Проект доиграет до конца и остановится");
});

// ==================== STAGE / DSP / AMBIENT CONTROLS ====================
function openStage(scrollToAmbient = false) {
  document.getElementById("stageOverlay").classList.remove("hidden");
  if (scrollToAmbient) {
    setTimeout(() => {
      document.getElementById("ambientSection")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  }
}
function closeStage() { document.getElementById("stageOverlay").classList.add("hidden"); }
function setVizMode(mode) {
  engine.setVizMode(mode);
  document.getElementById("stageModeChip").textContent = mode.toUpperCase();
  document.querySelectorAll(".viz-btn").forEach((b) => b.classList.toggle("active", b.dataset.viz === mode));
}
function setSpatial8D(enabled) {
  const on = engine.set8D(enabled);
  const btn = document.getElementById("spatial8dBtn");
  btn.classList.toggle("active", on);
  btn.textContent = on ? "8D Звук: ВКЛ" : "8D Звук: ВЫКЛ";
  return on;
}
function applySleepTimer(mins) {
  const el = document.getElementById("sleepCountdown");
  engine.setSleepTimer(
    mins,
    (txt) => {
      if (txt) { el.textContent = txt; el.classList.remove("hidden"); }
      else { el.textContent = ""; el.classList.add("hidden"); }
    },
    () => showToast("Таймер сна: воспроизведение остановлено")
  );
}

document.getElementById("openStageBtn").addEventListener("click", () => openStage(false));
document.getElementById("openAmbientBtn").addEventListener("click", () => openStage(true));
document.getElementById("stageCloseBtn").addEventListener("click", closeStage);
document.getElementById("stageOverlay").addEventListener("click", (e) => { if (e.target.id === "stageOverlay") closeStage(); });
document.querySelectorAll(".viz-btn").forEach((b) => b.addEventListener("click", () => setVizMode(b.dataset.viz)));
document.querySelectorAll("#eqPresetBtns .dsp-pill").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll("#eqPresetBtns .dsp-pill").forEach((x) => x.classList.remove("active"));
  b.classList.add("active");
  engine.setEqPreset(b.dataset.eq);
  showToast(`EQ пресет: ${b.textContent}`);
}));
document.getElementById("spatial8dBtn").addEventListener("click", () => setSpatial8D(!engine.spatial8D));
document.getElementById("speedSelect").addEventListener("change", (e) => {
  const rate = Number(e.target.value) || 1;
  audioEl.playbackRate = rate;
  if (videoEl.src) videoEl.playbackRate = rate;
});
document.getElementById("sleepTimerSelect").addEventListener("change", (e) => applySleepTimer(e.target.value));

// Lyrics Drawer
function openLyrics(track) {
  const t = track || state.currentTrack;
  if (!t) { showToast("Сначала выберите трек"); return; }
  document.getElementById("lyricsTitle").textContent = t.title;
  document.getElementById("lyricsMeta").innerHTML = [
    t.artist ? `<span class="meta-tag">${esc(t.artist)}</span>` : "",
    t.frequency_tag ? `<span class="meta-tag">${esc(t.frequency_tag)}</span>` : "",
    t.bpm ? `<span class="meta-tag">${t.bpm} BPM</span>` : "",
  ].join("");
  document.getElementById("lyricsBody").textContent =
    [t.lyrics, t.description].filter(Boolean).join("\n\n—\n") || "Текст для этого трека ещё не добавлен.";
  document.getElementById("lyricsDrawer").classList.remove("hidden");
}
document.getElementById("openLyricsBtn").addEventListener("click", () => openLyrics());
document.getElementById("lyricsCloseBtn").addEventListener("click", () => document.getElementById("lyricsDrawer").classList.add("hidden"));

// ==================== REQUEST / BUY / OFFER-PRICE MODAL ====================
function openRequestModal({ type, itemId = "", title, listedPrice = "", allowCustomPrice = true, defaultCustomPrice = false, commentHint = "" }) {
  const modal = document.getElementById("requestModal");
  const kickerMap = {
    download_track: "ЗАПРОС НА СКАЧИВАНИЕ ТРЕКА",
    buy_album: "ПОКУПКА АЛЬБОМА",
    buy_volume: "ПОКУПКА ТОМА",
    custom_price: "ПРЕДЛОЖИТЬ СВОЮ ЦЕНУ",
    custom_order: "ЗАКАЗ ПЕРСОНАЛЬНОЙ ПЕСНИ / АЛЬБОМА",
  };
  document.getElementById("reqModalKicker").textContent = kickerMap[type] || "ЗАЯВКА В TELEGRAM";
  document.getElementById("reqModalTitle").textContent = title;
  document.getElementById("reqType").value = type;
  document.getElementById("reqItemId").value = itemId;
  document.getElementById("reqItemTitle").value = title;
  document.getElementById("reqListedPrice").value = listedPrice;

  document.getElementById("reqItemBox").innerHTML = `
    <div><strong>${esc(title)}</strong></div>
    ${listedPrice ? `<div style="color:var(--accent);font-family:var(--font-mono);margin-top:4px;">Цена: ${esc(listedPrice)}</div>` : ""}
    <div style="font-size:0.78rem;color:var(--muted);margin-top:4px;">Скачивание на сайте закрыто — после заявки файл или ссылка придёт вам лично в Telegram.</div>
  `;

  const customRow = document.getElementById("customPriceToggleRow");
  const customChk = document.getElementById("reqUseCustomPrice");
  const customInpRow = document.getElementById("customPriceInputRow");
  customRow.classList.toggle("hidden", !allowCustomPrice);
  customChk.checked = Boolean(defaultCustomPrice);
  customInpRow.classList.toggle("hidden", !customChk.checked);
  document.getElementById("reqOfferedPrice").value = "";
  document.getElementById("reqComment").placeholder = commentHint || "Напишите детали, повод, стиль или вопросы...";
  document.getElementById("reqKaspiHint").textContent = state.settings.kaspi_note || "Оплата через Kaspi-перевод после подтверждения в Telegram";
  document.getElementById("reqFormStatus").textContent = "";

  const updateDirectTg = () => {
    const tgUser = (state.settings.telegram_username || "GrifRift555").replace(/^@/, "");
    const offered = document.getElementById("reqOfferedPrice").value.trim();
    const msg = type === "custom_order"
      ? `Здравствуйте! Хочу заказать песню/альбом по теме: «${title}» (${listedPrice}).`
      : offered
        ? `Здравствуйте! Хочу получить «${title}». Предлагаю свою цену: ${offered}.`
        : `Здравствуйте! Хочу скачать / купить «${title}» (${listedPrice}).`;
    document.getElementById("reqDirectTgBtn").href = `https://t.me/${encodeURIComponent(tgUser)}?text=${encodeURIComponent(msg)}`;
  };
  updateDirectTg();
  document.getElementById("reqOfferedPrice").oninput = updateDirectTg;
  modal.classList.remove("hidden");
}

document.getElementById("reqUseCustomPrice").addEventListener("change", (e) => {
  document.getElementById("customPriceInputRow").classList.toggle("hidden", !e.target.checked);
});
document.getElementById("reqModalClose").addEventListener("click", () => document.getElementById("requestModal").classList.add("hidden"));
document.getElementById("requestModal").addEventListener("click", (e) => { if (e.target.id === "requestModal") document.getElementById("requestModal").classList.add("hidden"); });
document.getElementById("playerDownloadBtn").addEventListener("click", () => {
  if (!state.currentTrack) { showToast("Сначала выберите трек"); return; }
  openRequestModal({ type: "download_track", itemId: state.currentTrack.id, title: `Трек: ${state.currentTrack.title}`, listedPrice: state.currentTrack.price_label || "3$", allowCustomPrice: true });
});

document.getElementById("requestForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const st = document.getElementById("reqFormStatus");
  const btn = document.getElementById("reqSubmitBtn");
  btn.disabled = true;
  st.className = "form-status";
  st.textContent = "Отправка заявки...";
  const useCustom = document.getElementById("reqUseCustomPrice").checked;
  const offered = useCustom ? document.getElementById("reqOfferedPrice").value.trim() : "";
  const rawType = document.getElementById("reqType").value;
  try {
    const res = await submitPublicRequest({
      request_type: offered && rawType !== "custom_order" ? "custom_price" : rawType,
      item_id: document.getElementById("reqItemId").value,
      item_title: document.getElementById("reqItemTitle").value,
      listed_price: document.getElementById("reqListedPrice").value,
      offered_price: offered,
      customer_name: document.getElementById("reqCustomerName").value.trim(),
      customer_contact: document.getElementById("reqCustomerContact").value.trim(),
      comment: document.getElementById("reqComment").value.trim(),
    });
    st.className = "form-status ok";
    st.textContent = res.telegram_sent
      ? "✓ Заявка принята и мгновенно отправлена в Telegram автору!"
      : "✓ Заявка сохранена! Вы также можете сразу написать в Telegram по кнопке справа.";
    voiceAI.speak("Ваша заявка успешно отправлена.");
    showToast("Заявка отправлена!");
    document.getElementById("reqComment").value = "";
  } catch (err) {
    st.className = "form-status err";
    st.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

// ==================== VIEWS RENDERING ====================
const openTrackPanels = new Set();
const PRACTICE_KEY = "aether_practice_state_v1";

function readPracticeState() {
  try { return JSON.parse(localStorage.getItem(PRACTICE_KEY) || "{}"); } catch { return {}; }
}
function getPracticeEntry(trackId) {
  const entry = readPracticeState()[trackId];
  return { done: Boolean(entry?.done), note: String(entry?.note || "") };
}
function savePracticeEntry(trackId, patch) {
  const all = readPracticeState();
  all[trackId] = { ...(all[trackId] || { done: false, note: "" }), ...patch, updatedAt: Date.now() };
  try { localStorage.setItem(PRACTICE_KEY, JSON.stringify(all)); } catch {}
  return all[trackId];
}

function getTrackShareUrl(tr) {
  const proj = projectOfTrack(tr);
  if (proj?.slug) {
    return `${location.origin}${location.pathname}#project/${encodeURIComponent(proj.slug)}?track=${encodeURIComponent(tr.id)}`;
  }
  return `${location.origin}${location.pathname}#track/${encodeURIComponent(tr.id)}`;
}

function formatCardText(text, kind) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  return lines.map((line) => {
    const raw = line.trim();
    if (!raw) return `<div class="tc-gap"></div>`;
    const m = raw.match(/^([^:]{1,32}):\s*(.*)$/);
    if (!m) return `<div class="tc-line tc-plain">${esc(raw)}</div>`;
    const key = m[1].trim();
    const low = key.toLowerCase();
    const extra = kind === "action" && (low.startsWith("практика") ? " tc-practice" : low.startsWith("вопрос") ? " tc-question" : "");
    return `<div class="tc-line${extra}"><span class="tc-key">${esc(key)}:</span>${m[2] ? ` <span class="tc-val">${esc(m[2])}</span>` : ""}</div>`;
  }).join("");
}

function renderTrackRow(tr, opts = {}) {
  const proj = projectOfTrack(tr);
  const book = isBook(proj);
  const isPlaying = state.currentTrack?.id === tr.id && !audioEl.paused;
  const isFav = state.favorites.has(tr.id);
  const hasMedia = Boolean(tr.audio_url || tr.video_url);
  const previewSec = getPreviewLimit(tr);
  const detailsText = String(tr.details_text || "").trim();
  const actionText = String(tr.action_text || "").trim();
  const detailsLabel = String(tr.details_label || "").trim() || "Паспорт";
  const actionLabel = String(tr.action_label || "").trim() || "Описание";
  const dOpen = openTrackPanels.has(tr.id + ":details");
  const aOpen = openTrackPanels.has(tr.id + ":action");
  const pState = actionText ? getPracticeEntry(tr.id) : { done: false, note: "" };
  const vol = tr.volume_id ? state.volumes.find((v) => v.id === tr.volume_id) : null;
  const ctxHtml = opts.showContext && proj
    ? `<span class="search-context-badge">${book ? "📚" : "🎵"} ${esc(proj.title)}${vol ? " · " + esc(vol.title) : ""}</span>`
    : "";

  const toggles = (detailsText || actionText) ? `
      <div class="track-toggles">
        ${detailsText ? `<button type="button" class="track-toggle tt-details ${dOpen ? "open" : ""}" data-toggle-panel="details" data-toggle-id="${tr.id}" aria-expanded="${dOpen}"><span class="tt-ico">📋</span><span>${esc(detailsLabel)}</span><span class="tt-chev">▾</span></button>` : ""}
        ${actionText ? `<button type="button" class="track-toggle tt-action ${aOpen ? "open" : ""} ${pState.done ? "done" : ""}" data-toggle-panel="action" data-toggle-id="${tr.id}" aria-expanded="${aOpen}"><span class="tt-ico">✨</span><span>${esc(actionLabel)}</span><span class="tt-done-badge" data-done-badge="${tr.id}" style="${pState.done ? "" : "display:none;"}">✓</span><span class="tt-chev">▾</span></button>` : ""}
      </div>` : "";
  const panels = (detailsText || actionText) ? `
      ${detailsText ? `<div class="track-panel tp-details ${dOpen ? "open" : ""}" data-panel="details" data-panel-id="${tr.id}"><div class="track-panel-inner"><div class="track-card"><div class="track-card-head">📋 ${esc(detailsLabel)}</div>${formatCardText(detailsText, "details")}</div></div></div>` : ""}
      ${actionText ? `<div class="track-panel tp-action ${aOpen ? "open" : ""}" data-panel="action" data-panel-id="${tr.id}"><div class="track-panel-inner"><div class="track-card track-card-action"><div class="track-card-head">✨ ${esc(actionLabel)}</div>${formatCardText(actionText, "action")}<div class="practice-interactive" data-practice-box="${tr.id}"><div class="practice-bar"><button type="button" class="practice-done-btn ${pState.done ? "checked" : ""}" data-practice-done="${tr.id}">${pState.done ? "✓ Выполнено" : "○ Отметить выполненным"}</button><span class="practice-saved-badge" data-practice-saved="${tr.id}">✓ Сохранено</span></div><div class="practice-note-wrap"><label class="practice-note-label" for="pnote_${tr.id}">📝 Моя заметка</label><textarea id="pnote_${tr.id}" class="practice-note" data-practice-note="${tr.id}" rows="2" placeholder="Запишите свои наблюдения или ответ на вопрос дня...">${esc(pState.note)}</textarea></div></div></div></div></div>` : ""}` : "";
  return `
  <div class="track-item" data-track-item="${tr.id}">
    <div class="track-row ${state.currentTrack?.id === tr.id ? "playing" : ""}" data-track-id="${tr.id}">
      <button class="track-play-btn" data-play-id="${tr.id}" title="${hasMedia ? "Слушать" : "MP3 пока не загружен"}" style="${hasMedia ? "" : "opacity:0.45;"}">${isPlaying ? "⏸" : "▶"}</button>
      <div class="track-main">
        <div class="track-title-line">
          <span class="track-name">${tr.track_number ? `${tr.track_number}. ` : ""}${esc(tr.title)}</span>
          ${tr.media_type === "video" ? `<span class="track-type-pill">🎬 VIDEO</span>` : ""}
          ${previewSec > 0 ? `<span class="track-preview-pill">⏱ Превью ${previewSec}с</span>` : ""}
          ${tr.frequency_tag ? `<span class="track-freq-pill">${esc(tr.frequency_tag)}</span>` : ""}
          ${!hasMedia ? `<span class="meta-tag" style="font-size:0.68rem;">текст / практика</span>` : ""}
        </div>
        <div class="track-sub">
          <span>${esc(tr.artist || "AETHER // 2098")}</span>
          ${tr.duration_sec ? `<span>${fmtTime(tr.duration_sec)}</span>` : ""}
          <span>▶ ${tr.plays_count || 0}</span>
          ${ctxHtml}
        </div>
        ${toggles}
      </div>
      <div class="track-actions">
        <button class="icon-btn fav-btn ${isFav ? "active" : ""}" data-fav-id="${tr.id}" title="В избранное">${isFav ? "♥" : "♡"}</button>
        ${tr.lyrics || tr.description ? `<button class="icon-btn" data-lyrics-id="${tr.id}" title="Текст и история">📜</button>` : ""}
        <button class="icon-btn" data-share-id="${tr.id}" title="${book ? "Поделиться ссылкой на главу" : "Поделиться треком"}">🔗</button>
        <button class="dl-price-btn" data-dl-id="${tr.id}">⬇ ${book ? "Скачать главу" : "Скачать"} · ${esc(tr.price_label || "3$")}</button>
      </div>
    </div>
    ${panels}
  </div>
  `;
}

function bindTrackRowEvents(container, customQueue = null) {
  container.querySelectorAll("[data-play-id]").forEach((b) => {
    b.addEventListener("click", () => {
      const id = b.dataset.playId;
      if (state.currentTrack?.id === id) togglePlayPause();
      else playTrackById(id, customQueue);
    });
  });
  container.querySelectorAll("[data-fav-id]").forEach((b) => b.addEventListener("click", () => toggleFavorite(b.dataset.favId)));
  container.querySelectorAll("[data-lyrics-id]").forEach((b) => b.addEventListener("click", () => openLyrics(state.tracks.find((x) => x.id === b.dataset.lyricsId))));
  container.querySelectorAll("[data-share-id]").forEach((b) => b.addEventListener("click", async () => {
    const tr = state.tracks.find((x) => x.id === b.dataset.shareId);
    if (!tr) return;
    const url = getTrackShareUrl(tr);
    const isTouch = matchMedia("(pointer: coarse)").matches;
    if (isTouch && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: tr.title, text: "Слушать в AETHER // 2098: " + tr.title, url });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast("Ссылка на трек скопирована");
    } catch {
      showToast(url);
    }
  }));
  container.querySelectorAll("[data-toggle-panel]").forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const key = b.dataset.toggleId + ":" + b.dataset.togglePanel;
    const open = !openTrackPanels.has(key);
    if (open) openTrackPanels.add(key); else openTrackPanels.delete(key);
    b.classList.toggle("open", open);
    b.setAttribute("aria-expanded", String(open));
    const item = b.closest(".track-item");
    item?.querySelectorAll(".track-panel").forEach((p) => {
      if (p.dataset.panel === b.dataset.togglePanel && p.dataset.panelId === b.dataset.toggleId) p.classList.toggle("open", open);
    });
  }));
  container.querySelectorAll("[data-practice-done]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = b.dataset.practiceDone;
    const cur = getPracticeEntry(id);
    const next = savePracticeEntry(id, { done: !cur.done });
    b.classList.toggle("checked", next.done);
    b.textContent = next.done ? "✓ Выполнено" : "○ Отметить выполненным";
    const item = b.closest(".track-item");
    const badge = item?.querySelector(`[data-done-badge="${id}"]`);
    if (badge) badge.style.display = next.done ? "" : "none";
    const tBtn = item?.querySelector(`.tt-action[data-toggle-id="${id}"]`);
    if (tBtn) tBtn.classList.toggle("done", next.done);
    const saved = item?.querySelector(`[data-practice-saved="${id}"]`);
    if (saved) { saved.classList.add("show"); setTimeout(() => saved.classList.remove("show"), 1500); }
  }));
  container.querySelectorAll("[data-practice-note]").forEach((ta) => {
    let timer = null;
    ta.addEventListener("input", () => {
      const id = ta.dataset.practiceNote;
      clearTimeout(timer);
      timer = setTimeout(() => {
        savePracticeEntry(id, { note: ta.value });
        const saved = ta.closest(".practice-interactive")?.querySelector(`[data-practice-saved="${id}"]`);
        if (saved) { saved.classList.add("show"); setTimeout(() => saved.classList.remove("show"), 1500); }
      }, 220);
    });
  });
  container.querySelectorAll("[data-dl-id]").forEach((b) => b.addEventListener("click", () => {
    const tr = state.tracks.find((x) => x.id === b.dataset.dlId);
    if (!tr) return;
    openRequestModal({ type: "download_track", itemId: tr.id, title: `${isBook(projectOfTrack(tr)) ? "Глава" : "Трек"}: ${tr.title}`, listedPrice: tr.price_label || "3$", allowCustomPrice: true });
  }));
}

function renderSearchResults() {
  applyTheme("#e8c088", "#b87333");
  const q = state.searchQuery.trim().toLowerCase();
  const matchedProjects = state.projects.filter((p) => {
    const albs = state.albums.filter((a) => a.project_id === p.id);
    const vols = state.volumes.filter((v) => albs.some((a) => a.id === v.album_id));
    const hay = [
      p.title, p.subtitle, p.description, p.badge_text,
      ...albs.map((a) => a.title + " " + (a.description || "")),
      ...vols.map((v) => v.title + " " + (v.description || "")),
    ].join(" ").toLowerCase();
    return hay.includes(q);
  });
  const matchedTracks = state.tracks.filter((t) => {
    const proj = projectOfTrack(t);
    const vol = t.volume_id ? state.volumes.find((v) => v.id === t.volume_id) : null;
    const hay = [
      t.title, t.artist, t.frequency_tag, t.lyrics, t.description,
      t.details_label, t.details_text, t.action_label, t.action_text,
      proj?.title, vol?.title,
    ].join(" ").toLowerCase();
    return hay.includes(q);
  });

  mainShell.innerHTML = `
    <div class="sec-head" style="margin-top:0;">
      <div>
        <h2 class="sec-title">Поиск: «${esc(state.searchQuery)}»</h2>
        <p class="sec-sub">Проектов и книг: ${matchedProjects.length} · Треков и глав: ${matchedTracks.length}</p>
      </div>
      <button class="btn-neon btn-sm btn-ghost" id="clearSearchBtn">Сбросить поиск ✕</button>
    </div>
    ${matchedProjects.length ? `
      <div class="sec-head" style="margin-top:8px;"><h3 class="sec-title" style="font-size:1rem;">🌌 ПРОЕКТЫ И АУДИОКНИГИ (${matchedProjects.length})</h3></div>
      <div class="projects-grid" style="margin-bottom:24px;">
        ${matchedProjects.map((p) => `
          <div class="holo-card" style="--card-accent:${esc(p.accent_color)};--card-accent-2:${esc(p.secondary_color)};">
            <a href="#project/${esc(p.slug)}" class="card-cover search-proj-link">
              ${p.cover_url ? `<img src="${esc(p.cover_url)}" alt="${esc(p.title)}" />` : `<div class="card-cover-glyph">${esc(p.title.slice(0, 6))}</div>`}
              <span class="card-badge">${isBook(p) ? "📚 АУДИОКНИГА" : "🎵 ПРОЕКТ"}</span>
            </a>
            <div class="card-body">
              <a href="#project/${esc(p.slug)}" class="search-proj-link"><h3 class="card-title">${esc(p.title)}</h3></a>
              <p class="card-sub">${esc(p.subtitle || p.description)}</p>
            </div>
          </div>
        `).join("")}
      </div>
    ` : ""}
    ${matchedTracks.length ? `
      <div class="sec-head" style="margin-top:8px;"><h3 class="sec-title" style="font-size:1rem;">🎵 ТРЕКИ, ГЛАВЫ И ИДЕИ (${matchedTracks.length})</h3></div>
      <div class="tracklist">${matchedTracks.map((t) => renderTrackRow(t, { showContext: true })).join("")}</div>
    ` : ""}
    ${!matchedProjects.length && !matchedTracks.length ? `<div class="empty-state">По запросу «${esc(state.searchQuery)}» ничего не найдено</div>` : ""}
  `;

  mainShell.querySelector("#clearSearchBtn")?.addEventListener("click", () => {
    state.searchQuery = "";
    const inp = document.getElementById("globalSearchInput");
    if (inp) inp.value = "";
    renderCurrentRoute();
  });
  mainShell.querySelectorAll(".search-proj-link").forEach((a) => a.addEventListener("click", () => {
    state.searchQuery = "";
    const inp = document.getElementById("globalSearchInput");
    if (inp) inp.value = "";
  }));
  bindTrackRowEvents(mainShell, matchedTracks.filter((t) => t.audio_url || t.video_url));
}

function renderHome(section = "music") {
  applyTheme("#e8c088", "#b87333");
  const books = section === "audiobook";
  const s = state.settings;
  if (state.searchQuery.trim()) {
    renderSearchResults();
    return;
  }

  const secProjects = sectionProjects(section);
  const secAlbumIds = albumIdsOfProjects(secProjects);
  const playableTracks = state.tracks.filter((t) => (t.audio_url || t.video_url) && secAlbumIds.has(t.album_id));
  const secVolumes = state.volumes.filter((v) => secAlbumIds.has(v.album_id));
  const secTracks = state.tracks.filter((t) => secAlbumIds.has(t.album_id));

  mainShell.innerHTML = `
    <section class="hero-card">
      <div class="hero-kicker">◈ ${esc(s.tagline || "ТЁПЛАЯ НЕЙРОЗВУКОВАЯ ВСЕЛЕННАЯ")}</div>
      <h1 class="hero-title">${esc(s.site_name || "AETHER // 2098")}</h1>
      <p class="hero-sub">${esc(s.hero_subtitle || "")}</p>
      <div class="hero-actions">
        <button class="btn-neon btn-primary" id="heroPlayAllBtn">▶ Запустить поток</button>
        <button class="btn-neon btn-gold-link" id="heroOpenAmbientBtn">🌿 Звуки природы & Глюкофоны (14)</button>
        <a href="#orders" class="btn-neon btn-ghost">✨ Заказать песню или альбом</a>
        <button type="button" class="btn-neon btn-ghost hero-install-btn" id="heroInstallBtn">📲 Установить на телефон</button>
      </div>
      <div class="hero-stats">
        <div><strong>${secProjects.length}</strong> ${books ? "Аудиокниг" : "Проектов"}</div>
        <div><strong>${secVolumes.length}</strong> ${books ? "Томов / частей" : "Томов"}</div>
        <div><strong>${secTracks.length}</strong> ${books ? "Глав" : "Треков и практик"}</div>
        <div><strong>АВТОПЕРЕХОД</strong> Непрерывный поток по всему проекту</div>
      </div>
    </section>

    <div class="sec-head">
      <div>
        <h2 class="sec-title">${books ? "📚 АУДИОКНИГИ" : "МУЗЫКАЛЬНЫЕ ПРОЕКТЫ"}</h2>
        <p class="sec-sub">${books ? "Откройте книгу — главы и тома читаются одна за другой без остановок, а место остановки запоминается" : "Откройте любой проект — треки и тома проигрываются один за другим без остановок"}</p>
      </div>
    </div>

    <div class="projects-grid">
      ${secProjects.map((p) => {
        const albs = state.albums.filter((a) => a.project_id === p.id);
        const volsCount = state.volumes.filter((v) => albs.some((a) => a.id === v.album_id)).length;
        const trCount = state.tracks.filter((t) => albs.some((a) => a.id === t.album_id)).length;
        return `
          <div class="holo-card" style="--card-accent:${esc(p.accent_color)};--card-accent-2:${esc(p.secondary_color)};">
            <a href="#project/${esc(p.slug)}" class="card-cover">
              ${p.cover_url ? `<img src="${esc(p.cover_url)}" alt="${esc(p.title)}" />` : `<div class="card-cover-glyph">${esc(p.title.slice(0, 6))}</div>`}
              <span class="card-badge">${esc(p.badge_text || "2098")}</span>
            </a>
            <div class="card-body">
              <a href="#project/${esc(p.slug)}"><h3 class="card-title">${esc(p.title)}</h3></a>
              <p class="card-sub">${esc(p.subtitle || p.description)}</p>
              <div class="card-meta-row">
                ${volsCount ? `<span class="meta-tag">📚 ${isBook(p) ? "Томов / частей" : "Томов"}: ${volsCount}</span>` : `<span class="meta-tag">${isBook(p) ? "📖 Цельная книга" : "💿 Прямой поток"}</span>`}
                <span class="meta-tag">${isBook(p) ? "📖 Глав" : "🎵 Треков"}: ${trCount}</span>
              </div>
            </div>
            <div class="card-footer">
              <a href="#project/${esc(p.slug)}" class="btn-neon btn-sm btn-primary" style="flex:1;">▶ ${isBook(p) ? "Слушать книгу" : "Слушать проект"}</a>
              ${p.external_url ? `<a href="${esc(p.external_url)}" target="_blank" rel="noopener" class="btn-neon btn-sm btn-gold-link">${esc(p.external_url_label || "Открыть сайт проекта")} ↗</a>` : ""}
            </div>
          </div>
        `;
      }).join("") || `<div class="empty-state">${books ? "Аудиокниги ещё не добавлены. Добавьте книгу в Админке или через Telegram-бота." : "Проекты ещё не добавлены. Откройте Админку."}</div>`}
    </div>

    <div class="sec-head">
      <div>
        <h2 class="sec-title">${books ? "ГЛАВЫ В ЭФИРЕ" : "ТРЕКИ В ЭФИРЕ"}</h2>
        <p class="sec-sub">Включите любой трек — воспроизведение плавно пройдёт по всему проекту</p>
      </div>
    </div>
    <div class="tracklist">
      ${playableTracks.slice(0, 10).map((t) => renderTrackRow(t)).join("")}
    </div>
  `;

  mainShell.querySelector("#heroPlayAllBtn")?.addEventListener("click", () => {
    if (playableTracks.length) playTrackById(playableTracks[0].id);
  });
  mainShell.querySelector("#heroOpenAmbientBtn")?.addEventListener("click", () => openStage(true));
  const hiBtn = mainShell.querySelector("#heroInstallBtn");
  if (hiBtn) {
    if (isStandaloneApp()) { hiBtn.textContent = "✓ Приложение установлено"; hiBtn.disabled = true; }
    else hiBtn.addEventListener("click", triggerInstallFlow);
  }
  bindTrackRowEvents(mainShell);
}

// Render single album inline inside project OR standalone.
// Projects with volumes: each volume is a stacked section with its own tracklist directly underneath its header.
function renderAlbumContent(project, album, showBreadcrumb) {
  const volumes = state.volumes
    .filter((v) => v.album_id === album.id)
    .sort((a, b) => (a.volume_number - b.volume_number) || (a.sort_order - b.sort_order));
  const allAlbumTracks = state.tracks
    .filter((t) => t.album_id === album.id)
    .sort((a, b) => (a.track_number - b.track_number) || a.created_at.localeCompare(b.created_at));
  const hasVolumes = Boolean(album.use_volumes && volumes.length > 0);
  const projectQueue = project ? buildProjectQueue(project.id) : allAlbumTracks.filter((t) => t.audio_url || t.video_url);
  const book = isBook(project);
  const W = book
    ? { item1: "глава", item2: "главы", item5: "глав", vols: "ТОМА / ЧАСТИ", empty: "В этом томе пока нет глав", listenAll: "Слушать книгу", buyAll: "📖 Купить книгу", loose: "Другие главы книги", allTitle: "ВСЕ ГЛАВЫ КНИГИ", crumb: "← Все аудиокниги", crumbHref: "#audiobooks", emptyAll: "В этой книге пока нет глав" }
    : { item1: "трек", item2: "трека", item5: "треков", vols: "ТОМА", empty: "В этом томе пока нет треков", listenAll: "Слушать всё подряд", buyAll: "💿 Купить альбом", loose: "Другие треки альбома", allTitle: "ВСЕ ТРЕКИ ПРОЕКТА", crumb: "← Все проекты", crumbHref: "#home", emptyAll: "В этом разделе пока нет треков" };
  const plural = (n) => (n % 10 === 1 && n % 100 !== 11) ? W.item1 : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) ? W.item2 : W.item5;

  const volSection = (v, tracks, idxLabel) => {
    const collapsed = state.collapsedVolumes.has(v.id);
    const isPlaying = Boolean(state.currentTrack && tracks.some((t) => t.id === state.currentTrack.id));
    const playable = tracks.filter((t) => t.audio_url || t.video_url);
    return [
      '<section class="vol-section ' + (collapsed ? "collapsed " : "") + (isPlaying ? "now-playing" : "") + '" data-vol-section="' + v.id + '" id="vol-' + v.id + '">',
      '  <div class="vol-section-head">',
      '    <button type="button" class="vol-section-toggle" data-vol-toggle="' + v.id + '" aria-expanded="' + (!collapsed) + '" title="Свернуть / развернуть список">',
      '      <span class="vol-chevron">' + (collapsed ? "▸" : "▾") + '</span>',
      '      <span class="vol-num">' + esc(idxLabel) + '</span>',
      '      <span class="vol-section-titles">',
      '        <span class="vol-section-title">' + (isPlaying ? "🔊 " : "") + esc(v.title) + '</span>',
      '        <span class="vol-section-meta">' + tracks.length + ' ' + plural(tracks.length) + (v.price_label ? " · " + esc(v.price_label) : "") + '</span>',
      '      </span>',
      '    </button>',
      '    <div class="vol-section-actions">',
      playable.length ? '      <button type="button" class="btn-neon btn-sm btn-primary" data-vol-play="' + v.id + '">▶ Слушать том</button>' : '',
      (v.price_label && v.id !== "__loose__") ? '      <button type="button" class="btn-neon btn-sm btn-ghost" data-vol-buy="' + v.id + '">📚 Купить том · ' + esc(v.price_label) + '</button>' : '',
      '    </div>',
      '  </div>',
      '  <div class="vol-section-body' + (collapsed ? " hidden" : "") + '">',
      v.description ? '    <p class="vol-section-desc">' + esc(v.description) + '</p>' : '',
      '    <div class="tracklist">',
      tracks.map((t) => renderTrackRow(t)).join("") || '<div class="empty-state">' + W.empty + '</div>',
      '    </div>',
      '  </div>',
      '</section>',
    ].join("\n");
  };

  let bodyHtml = "";
  if (hasVolumes) {
    const volIds = new Set(volumes.map((v) => v.id));
    const loose = allAlbumTracks.filter((t) => !t.volume_id || !volIds.has(t.volume_id));
    bodyHtml = [
      '<div class="sec-head" style="margin-bottom:12px;">',
      '  <div>',
      '    <h2 class="sec-title">' + W.vols + ' (' + volumes.length + ') · СПИСОК ПОД КАЖДЫМ ТОМОМ</h2>',
      '    <p class="sec-sub">Под каждым томом — его список ' + (book ? 'глав' : 'треков') + '. Включите люб' + (book ? 'ую главу' : 'ой трек') + ' — плеер сам пройдёт по всем томам до конца ' + (book ? 'книги' : 'проекта') + '</p>',
      '  </div>',
      '  <div style="display:flex;gap:8px;flex-wrap:wrap;">',
      '    <button class="btn-neon btn-sm btn-ghost" id="expandAllVolsBtn">▾ Развернуть все</button>',
      '    <button class="btn-neon btn-sm btn-ghost" id="collapseAllVolsBtn">▸ Свернуть все</button>',
      '  </div>',
      '</div>',
      '<div class="vol-sections">',
      volumes.map((v) => volSection(v, allAlbumTracks.filter((t) => t.volume_id === v.id), v.volume_number)).join(""),
      loose.length ? volSection({ id: "__loose__", title: W.loose, price_label: "", description: "" }, loose, "•") : "",
      '</div>',
    ].join("\n");
  } else {
    bodyHtml = [
      '<div class="sec-head" style="margin-bottom:12px;">',
      '  <div>',
      '    <h2 class="sec-title">' + W.allTitle + ' (' + allAlbumTracks.length + ')</h2>',
      '    <p class="sec-sub">Автоматическое непрерывное воспроизведение один за другим</p>',
      '  </div>',
      '</div>',
      '<div class="tracklist">',
      allAlbumTracks.map((t) => renderTrackRow(t)).join("") || '<div class="empty-state">' + W.emptyAll + '</div>',
      '</div>',
    ].join("\n");
  }

  mainShell.innerHTML = [
    '<div class="breadcrumb">',
    '  <a href="' + W.crumbHref + '">' + W.crumb + '</a>',
    (showBreadcrumb && project) ? '  <span>/</span> <a href="#project/' + esc(project.slug) + '">' + esc(project.title) + '</a>' : '',
    '  <span>/</span> <span>' + esc(showBreadcrumb ? album.title : (project?.title || album.title)) + '</span>',
    '</div>',
    '<section class="hero-card" style="padding:28px;">',
    '  <div class="hero-kicker">' + esc(project?.badge_text || album.genre || "ПРОЕКТ") + (album.frequency_tag ? " · " + esc(album.frequency_tag) : "") + '</div>',
    '  <h1 class="hero-title">' + esc(showBreadcrumb ? album.title : (project?.title || album.title)) + '</h1>',
    '  <p class="hero-sub">' + esc(showBreadcrumb ? album.description : (project?.description || album.description)) + '</p>',
    '  <div class="hero-actions">',
    '    <button class="btn-neon btn-primary" id="playProjectAllBtn">▶ ' + W.listenAll + ' (' + projectQueue.length + ')</button>',
    (book ? bookmarkButtonHtml(project) : ''),
    '    <button class="btn-neon btn-ghost" id="buyFullAlbumBtn">' + W.buyAll + ' · ' + esc(album.price_label || "30$") + '</button>',
    album.allow_custom_price !== false ? '    <button class="btn-neon btn-ghost" id="offerPriceAlbumBtn">💬 Предложить свою цену</button>' : '',
    project?.external_url ? '    <a href="' + esc(project.external_url) + '" target="_blank" rel="noopener" class="btn-neon btn-gold-link">🌐 ' + esc(project.external_url_label || "Открыть сайт проекта") + ' ↗</a>' : '',
    '  </div>',
    '</section>',
    bodyHtml,
  ].join("\n");

  const rerender = () => renderAlbumContent(project, album, showBreadcrumb);
  mainShell.querySelectorAll("[data-vol-toggle]").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.volToggle;
    if (state.collapsedVolumes.has(id)) state.collapsedVolumes.delete(id);
    else state.collapsedVolumes.add(id);
    rerender();
  }));
  mainShell.querySelector("#expandAllVolsBtn")?.addEventListener("click", () => {
    volumes.forEach((v) => state.collapsedVolumes.delete(v.id));
    state.collapsedVolumes.delete("__loose__");
    rerender();
  });
  mainShell.querySelector("#collapseAllVolsBtn")?.addEventListener("click", () => {
    volumes.forEach((v) => state.collapsedVolumes.add(v.id));
    state.collapsedVolumes.add("__loose__");
    rerender();
  });
  mainShell.querySelectorAll("[data-vol-play]").forEach((b) => b.addEventListener("click", () => {
    const vid = b.dataset.volPlay;
    const first = allAlbumTracks.find((t) => (t.audio_url || t.video_url) && (vid === "__loose__" ? !t.volume_id : t.volume_id === vid));
    if (first) playTrackById(first.id, projectQueue);
    else showToast("В этом томе пока нет загруженных MP3", true);
  }));
  mainShell.querySelectorAll("[data-vol-buy]").forEach((b) => b.addEventListener("click", () => {
    const v = volumes.find((x) => x.id === b.dataset.volBuy);
    if (!v) return;
    openRequestModal({ type: "buy_volume", itemId: v.id, title: album.title + " — " + v.title, listedPrice: v.price_label || "", allowCustomPrice: true });
  }));
  mainShell.querySelector("#resumeBookmarkBtn")?.addEventListener("click", () => resumeBookmark(project));
  mainShell.querySelector("#playProjectAllBtn")?.addEventListener("click", () => {
    if (projectQueue.length) playTrackById(projectQueue[0].id, projectQueue);
    else showToast("В этом проекте пока нет загруженных MP3", true);
  });
  mainShell.querySelector("#buyFullAlbumBtn")?.addEventListener("click", () => {
    openRequestModal({ type: "buy_album", itemId: album.id, title: (book ? "Книга: " : "Альбом: ") + album.title, listedPrice: album.price_label || "30$", allowCustomPrice: album.allow_custom_price !== false });
  });
  mainShell.querySelector("#offerPriceAlbumBtn")?.addEventListener("click", () => {
    openRequestModal({ type: "custom_price", itemId: album.id, title: (book ? "Книга: " : "Альбом: ") + album.title, listedPrice: album.price_label || "30$", allowCustomPrice: true, defaultCustomPrice: true });
  });

  bindTrackRowEvents(mainShell, projectQueue);
  syncPlayingHighlights();
}

function renderProject(slug) {
  const project = state.projects.find((p) => p.slug === slug || p.id === slug);
  if (!project) { renderHome(); return; }
  applyTheme(project.accent_color, project.secondary_color);
  const albums = state.albums.filter((a) => a.project_id === project.id);

  // If project has exactly 1 album (like Guitars & Lemonade, Fedot, or Hawkins), show tracks & volumes IMMEDIATELY!
  if (albums.length === 1) {
    renderAlbumContent(project, albums[0], false);
    return;
  }

  const projectQueue = buildProjectQueue(project.id);
  const book = isBook(project);
  mainShell.innerHTML = `
    <div class="breadcrumb"><a href="${book ? "#audiobooks" : "#home"}">${book ? "← Все аудиокниги" : "← Все проекты"}</a> <span>/</span> <span>${esc(project.title)}</span></div>
    <section class="hero-card" style="padding:30px;">
      <div class="hero-kicker">${esc(project.badge_text || "ПРОЕКТ 2098")}</div>
      <h1 class="hero-title">${esc(project.title)}</h1>
      <p class="hero-sub">${esc(project.description || project.subtitle)}</p>
      <div class="hero-actions">
        ${projectQueue.length ? `<button class="btn-neon btn-primary" id="playMultiProjBtn">▶ ${book ? "Слушать книгу" : "Слушать весь проект"} (${projectQueue.length})</button>` : ""}
        ${book ? bookmarkButtonHtml(project) : ""}
        ${project.external_url ? `<a href="${esc(project.external_url)}" target="_blank" rel="noopener" class="btn-neon btn-gold-link">🌐 ${esc(project.external_url_label || "Открыть сайт проекта")} ↗</a>` : ""}
      </div>
    </section>

    <div class="sec-head">
      <div>
        <h2 class="sec-title">АЛЬБОМЫ ПРОЕКТА (${albums.length})</h2>
        <p class="sec-sub">Выберите альбом для прослушивания или покупки</p>
      </div>
    </div>

    <div class="albums-grid">
      ${albums.map((a) => {
        const vols = state.volumes.filter((v) => v.album_id === a.id);
        const trs = state.tracks.filter((t) => t.album_id === a.id);
        return `
          <div class="holo-card" style="--card-accent:${esc(project.accent_color)};--card-accent-2:${esc(project.secondary_color)};">
            <a href="#album/${a.id}" class="card-cover">
              ${a.cover_url ? `<img src="${esc(a.cover_url)}" alt="${esc(a.title)}" />` : `<div class="card-cover-glyph">◈</div>`}
              ${a.frequency_tag ? `<span class="card-badge">${esc(a.frequency_tag)}</span>` : ""}
              ${a.price_label ? `<span class="card-price-badge">${esc(a.price_label)}</span>` : ""}
            </a>
            <div class="card-body">
              <a href="#album/${a.id}"><h3 class="card-title">${esc(a.title)}</h3></a>
              <p class="card-sub">${esc(a.description)}</p>
              <div class="card-meta-row">
                ${a.use_volumes ? `<span class="meta-tag">📚 Томов: ${vols.length}</span>` : `<span class="meta-tag">💿 Прямой альбом</span>`}
                <span class="meta-tag">🎵 Треков: ${trs.length}</span>
              </div>
            </div>
            <div class="card-footer">
              <a href="#album/${a.id}" class="btn-neon btn-sm btn-primary" style="flex:1;">Открыть</a>
              <button class="btn-neon btn-sm btn-ghost buy-alb-btn" data-id="${a.id}">Купить · ${esc(a.price_label || "30$")}</button>
            </div>
          </div>
        `;
      }).join("") || `<div class="empty-state">В этом проекте пока нет альбомов</div>`}
    </div>
  `;

  mainShell.querySelector("#resumeBookmarkBtn")?.addEventListener("click", () => resumeBookmark(project));
  mainShell.querySelector("#playMultiProjBtn")?.addEventListener("click", () => {
    if (projectQueue.length) playTrackById(projectQueue[0].id, projectQueue);
  });
  mainShell.querySelectorAll(".buy-alb-btn").forEach((b) => b.addEventListener("click", () => {
    const a = albums.find((x) => x.id === b.dataset.id);
    if (!a) return;
    openRequestModal({ type: "buy_album", itemId: a.id, title: `Альбом: ${a.title}`, listedPrice: a.price_label || "30$", allowCustomPrice: a.allow_custom_price !== false });
  }));
}

function renderAlbum(albumId) {
  const album = state.albums.find((a) => a.id === albumId);
  if (!album) { renderHome(); return; }
  const project = state.projects.find((p) => p.id === album.project_id);
  if (project) applyTheme(project.accent_color, project.secondary_color);
  renderAlbumContent(project, album, true);
}

function renderOrders() {
  applyTheme("#e8c088", "#b87333");
  mainShell.innerHTML = `
    <section class="hero-card">
      <div class="hero-kicker">✨ ПЕРСОНАЛЬНОЕ ТВОРЧЕСТВО ПОД КЛЮЧ</div>
      <h1 class="hero-title">Заказать песню или альбом</h1>
      <p class="hero-sub">Создадим уникальный трек, балладу, поздравление на день рождения, свадебный хит, медитацию в стиле Enigma или целый именной альбом — по вашей истории, с вашими именами и эмоциями.</p>
      <div class="hero-actions">
        <button class="btn-neon btn-primary" id="customIdeaOrderBtn">✦ Своя уникальная идея</button>
      </div>
    </section>

    <div class="orders-grid">
      ${state.orderPackages.map((pkg) => `
        <div class="holo-card" style="--card-accent:${esc(pkg.accent_color || "#e8c088")};">
          <div class="card-body">
            <div class="order-card-icon">${esc(pkg.icon || "🎵")}</div>
            <h3 class="card-title">${esc(pkg.title)}</h3>
            <p class="card-sub" style="color:var(--card-accent);font-weight:500;">${esc(pkg.subtitle)}</p>
            <p class="card-sub">${esc(pkg.description)}</p>
            <ul class="order-ideas">
              ${(pkg.ideas || []).map((idea) => `<li>${esc(idea)}</li>`).join("")}
            </ul>
            <div class="card-meta-row">
              <span class="meta-tag">⏱ ${esc(pkg.turnaround)}</span>
              <span class="meta-tag" style="color:#f5dbb0;">💎 ${esc(pkg.price_label)}</span>
            </div>
          </div>
          <div class="card-footer">
            <button class="btn-neon btn-primary order-pkg-btn" data-id="${pkg.id}" style="width:100%;">Заказать · ${esc(pkg.price_label)}</button>
          </div>
        </div>
      `).join("")}
    </div>
  `;

  mainShell.querySelector("#customIdeaOrderBtn").addEventListener("click", () => {
    openRequestModal({ type: "custom_order", title: "Индивидуальный заказ (своя идея)", listedPrice: "Обсуждается индивидуально", allowCustomPrice: true, commentHint: "Опишите вашу идею, повод, настроение, имена или любимый стиль музыки..." });
  });
  mainShell.querySelectorAll(".order-pkg-btn").forEach((b) => b.addEventListener("click", () => {
    const pkg = state.orderPackages.find((x) => x.id === b.dataset.id);
    if (!pkg) return;
    openRequestModal({ type: "custom_order", itemId: pkg.id, title: `Заказ: ${pkg.title}`, listedPrice: pkg.price_label, allowCustomPrice: true, commentHint: "Для кого песня, какие имена/истории упомянуть, желаемый стиль и срок..." });
  }));
}

function renderFavorites() {
  const favTracks = state.tracks.filter((t) => state.favorites.has(t.id));
  const favPlayable = favTracks.filter((t) => t.audio_url || t.video_url);
  mainShell.innerHTML = `
    <div class="sec-head" style="margin-top:0;">
      <div>
        <h2 class="sec-title">❤️ ИЗБРАННОЕ (${favTracks.length})</h2>
        <p class="sec-sub">Ваша личная подборка треков в Эфире 2098</p>
      </div>
      ${favPlayable.length ? `<button class="btn-neon btn-sm btn-primary" id="playFavsBtn">▶ Слушать избранное</button>` : ""}
    </div>
    <div class="tracklist">
      ${favTracks.map((t) => renderTrackRow(t, { showContext: true })).join("") || `<div class="empty-state">Нажмите ♡ рядом с любым треком, чтобы добавить его сюда</div>`}
    </div>
  `;
  mainShell.querySelector("#playFavsBtn")?.addEventListener("click", () => playTrackById(favPlayable[0].id, favPlayable));
  bindTrackRowEvents(mainShell, favPlayable);
}

// ==================== ROUTER & INIT ====================
function setActiveNav(nav) {
  document.querySelectorAll("[data-nav]").forEach((el) => el.classList.toggle("active", el.dataset.nav === nav));
}

function focusSharedTrack(trackId, autoPlay = false) {
  const tr = state.tracks.find((x) => x.id === trackId);
  if (!tr) return;
  prepareTrackInPlayer(tr);
  setTimeout(() => {
    const row = document.querySelector(`.track-row[data-track-id="${trackId}"]`);
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.classList.add("track-highlight");
      setTimeout(() => row.classList.remove("track-highlight"), 4500);
    }
    if (autoPlay) playTrackById(tr.id);
  }, 160);
}

function renderCurrentRoute() {
  const rawHash = (location.hash || "#home").replace(/^#/, "");
  const qIdx = rawHash.indexOf("?");
  const pathPart = qIdx >= 0 ? rawHash.slice(0, qIdx) : rawHash;
  const queryPart = qIdx >= 0 ? rawHash.slice(qIdx + 1) : "";
  const hashParams = new URLSearchParams(queryPart);
  const trackParam = hashParams.get("track") || new URLSearchParams(location.search).get("track") || "";
  const [route, param] = pathPart.split("/");

  if (state.searchQuery.trim() && route !== "admin") {
    renderSearchResults();
    return;
  }

  if (route === "admin") {
    setActiveNav("admin");
    adminPanel.render(mainShell);
  } else if (route === "audiobooks") {
    setActiveNav("audiobooks");
    renderHome("audiobook");
  } else if (route === "orders") {
    setActiveNav("orders");
    renderOrders();
  } else if (route === "favorites") {
    setActiveNav("favorites");
    renderFavorites();
  } else if (route === "project" && param) {
    const slug = decodeURIComponent(param);
    const pr = state.projects.find((p) => p.slug === slug || p.id === slug);
    setActiveNav(isBook(pr) ? "audiobooks" : "home");
    if (trackParam) {
      const tr = state.tracks.find((x) => x.id === trackParam);
      if (tr?.volume_id) state.collapsedVolumes.delete(tr.volume_id);
    }
    renderProject(slug);
    if (trackParam) focusSharedTrack(trackParam, false);
  } else if (route === "album" && param) {
    setActiveNav(isBook(projectOfAlbum(decodeURIComponent(param))) ? "audiobooks" : "home");
    renderAlbum(decodeURIComponent(param));
    if (trackParam) focusSharedTrack(trackParam, false);
  } else if (route === "track" && param) {
    const tid = decodeURIComponent(param);
    const tr = state.tracks.find((x) => x.id === tid);
    setActiveNav(isBook(projectOfTrack(tr)) ? "audiobooks" : "home");
    if (tr) {
      if (tr.volume_id) state.collapsedVolumes.delete(tr.volume_id);
      const alb = state.albums.find((a) => a.id === tr.album_id);
      const proj = alb ? state.projects.find((p) => p.id === alb.project_id) : null;
      if (proj) renderProject(proj.slug);
      else renderAlbum(tr.album_id);
      focusSharedTrack(tr.id, true);
    } else {
      renderHome();
    }
  } else {
    setActiveNav("home");
    renderHome();
  }
}

// Always force-open Admin Panel when clicking top-bar button (even if already on #admin)
document.getElementById("topAdminBtn")?.addEventListener("click", (e) => {
  e.preventDefault();
  if (location.hash !== "#admin") location.hash = "#admin";
  else renderCurrentRoute();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

document.getElementById("globalSearchInput").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  if (state.searchQuery.trim()) renderSearchResults();
  else renderCurrentRoute();
});

window.addEventListener("hashchange", renderCurrentRoute);

async function loadData() {
  const d = await fetchPublicData();
  state.projects = d.projects;
  state.albums = d.albums;
  state.volumes = d.volumes;
  state.tracks = d.tracks;
  state.orderPackages = d.orderPackages;
  state.settings = d.settings;
  document.getElementById("siteNameEl").textContent = d.settings.site_name || "AETHER // 2098";
  document.title = `${d.settings.site_name || "AETHER // 2098"} — Тёплая Звуковая Вселенная`;
  voiceAI.configure(d.settings);
  syncFavBadge();
}

(async () => {
  try {
    await loadData();
    voiceAI.armAutoGreeting();
    renderCurrentRoute();
  } catch (err) {
    mainShell.innerHTML = `<div class="empty-state">Ошибка подключения к Эфиру: ${esc(err.message)}</div>`;
  }
})();


// ==================== PWA INSTALL & SERVICE WORKER ====================
let deferredInstallPrompt = null;

function isStandaloneApp() {
  return Boolean(window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true);
}

function updateInstallUI() {
  const btn = document.getElementById("installAppBtn");
  const lbl = document.getElementById("installAppLabel");
  if (!btn) return;
  if (isStandaloneApp()) {
    btn.classList.add("installed");
    btn.disabled = true;
    if (lbl) lbl.textContent = "✓ Установлено";
  } else {
    btn.classList.remove("installed");
    btn.disabled = false;
    if (lbl) lbl.textContent = "Установить на телефон";
  }
}

function openInstallModal() {
  const modal = document.getElementById("installModal");
  const body = document.getElementById("installModalBody");
  const nativeBtn = document.getElementById("installModalNativeBtn");
  if (!modal || !body) return;

  const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (deferredInstallPrompt && nativeBtn) {
    nativeBtn.classList.remove("hidden");
  } else if (nativeBtn) {
    nativeBtn.classList.add("hidden");
  }

  body.innerHTML = isIOS ? `
    <div class="install-section-title">iPhone / iPad (Safari)</div>
    <div class="install-steps">
      <div class="install-step"><span class="install-step-num">1</span><div>Нажмите кнопку <b>«Поделиться»</b> (квадрат со стрелкой вверх) внизу экрана Safari.</div></div>
      <div class="install-step"><span class="install-step-num">2</span><div>Пролистайте вниз и выберите <b>«На экран „Домой“»</b>.</div></div>
      <div class="install-step"><span class="install-step-num">3</span><div>Нажмите <b>«Добавить»</b> — иконка AETHER // 2098 появится на главном экране!</div></div>
    </div>
  ` : `
    <div class="install-section-title">Android / Chrome / Edge</div>
    <div class="install-steps">
      <div class="install-step"><span class="install-step-num">1</span><div>Откройте меню браузера <b>⋮</b> (три точки в правом верхнем углу).</div></div>
      <div class="install-step"><span class="install-step-num">2</span><div>Выберите <b>«Установить приложение»</b> или <b>«Добавить на главный экран»</b>.</div></div>
      <div class="install-step"><span class="install-step-num">3</span><div>Подтвердите установку — приложение откроется без адресной строки, с иконкой на экране!</div></div>
    </div>
    <div class="install-section-title">iPhone / iPad (Safari)</div>
    <div class="install-steps">
      <div class="install-step"><span class="install-step-num">1</span><div>Нажмите <b>«Поделиться» ⬆️</b> → <b>«На экран „Домой“»</b> → <b>«Добавить»</b>.</div></div>
    </div>
  `;
  modal.classList.remove("hidden");
}

async function triggerInstallFlow() {
  if (isStandaloneApp()) {
    showToast("Приложение уже установлено!");
    return;
  }
  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (choice?.outcome === "accepted") {
        showToast("Приложение устанавливается на экран!");
        updateInstallUI();
      }
      return;
    } catch {}
  }
  openInstallModal();
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  updateInstallUI();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  updateInstallUI();
  showToast("AETHER // 2098 установлено на ваше устройство!");
});

document.getElementById("installAppBtn")?.addEventListener("click", triggerInstallFlow);
document.getElementById("installModalClose")?.addEventListener("click", () => document.getElementById("installModal")?.classList.add("hidden"));
document.getElementById("installModalOkBtn")?.addEventListener("click", () => document.getElementById("installModal")?.classList.add("hidden"));
document.getElementById("installModal")?.addEventListener("click", (e) => { if (e.target.id === "installModal") document.getElementById("installModal")?.classList.add("hidden"); });
document.getElementById("installModalNativeBtn")?.addEventListener("click", () => {
  document.getElementById("installModal")?.classList.add("hidden");
  triggerInstallFlow();
});
updateInstallUI();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
