import { fetchPublicData, submitPublicRequest, sendTrackEvent } from "./api.js";
import { AetherAudioEngine } from "./audio-engine.js";
import { AetherVoiceAI } from "./voice-ai.js";
import { AetherAdmin } from "./admin.js";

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
  favorites: new Set(JSON.parse(localStorage.getItem("aether_favs") || "[]")),
  queue: [],
  currentIndex: -1,
  currentTrack: null,
  activeVolumeByAlbum: {},
  searchQuery: "",
};

const mainShell = document.getElementById("mainShell");
const audioEl = document.getElementById("mainAudio");
const videoEl = document.getElementById("stageVideo");
const canvasEl = document.getElementById("visualizerCanvas");

// Anti-download: disable context menu on audio/video/stage
[audioEl, videoEl, canvasEl].forEach((el) => {
  el.addEventListener("contextmenu", (e) => e.preventDefault());
});

const engine = new AetherAudioEngine(audioEl, videoEl, canvasEl);

function showToast(msg, isErr = false) {
  const stack = document.getElementById("toastStack");
  const d = document.createElement("div");
  d.className = "toast" + (isErr ? " err" : "");
  d.textContent = msg;
  stack.appendChild(d);
  setTimeout(() => d.remove(), 4200);
}

const voiceAI = new AetherVoiceAI({
  onToast: showToast,
  onPlay: () => {
    if (!state.currentTrack && state.tracks.length) {
      playTrackById(state.tracks[0].id, state.tracks);
    } else {
      togglePlayPause(true);
    }
  },
  onPause: () => togglePlayPause(false),
  onNext: () => playNext(),
  onPrev: () => playPrev(),
  on8D: (v) => setSpatial8D(v),
  onToggle8D: () => setSpatial8D(!engine.spatial8D),
  onAmbient: (kind, pct) => {
    engine.setAmbient(kind, pct);
    const inp = document.querySelector(`input[data-ambient="${kind}"]`);
    if (inp) inp.value = String(pct);
  },
  onClearAmbient: () => {
    document.querySelectorAll("input[data-ambient]").forEach((inp) => {
      inp.value = "0";
      engine.setAmbient(inp.dataset.ambient, 0);
    });
  },
  onSleepTimer: (m) => {
    const sel = document.getElementById("sleepTimerSelect");
    if (sel) sel.value = String(m);
    applySleepTimer(m);
  },
  onOpenStage: () => openStage(),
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
  const a = accent || "#00f0ff";
  const b = secondary || "#8b5cf6";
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
  localStorage.setItem("aether_favs", JSON.stringify(Array.from(state.favorites)));
  syncFavBadge();
  renderCurrentRoute();
}

// ==================== PLAYER LOGIC ====================
function playTrackById(trackId, queueList) {
  const list = queueList && queueList.length ? queueList : state.tracks;
  const idx = list.findIndex((t) => t.id === trackId);
  if (idx < 0) return;

  state.queue = list;
  state.currentIndex = idx;
  const track = list[idx];
  state.currentTrack = track;

  const album = state.albums.find((a) => a.id === track.album_id);
  const project = album ? state.projects.find((p) => p.id === album.project_id) : null;
  if (project) applyTheme(project.accent_color, project.secondary_color);

  const src = track.audio_url || track.video_url;
  if (!src) {
    showToast("У этого трека ещё не загружен медиафайл", true);
    return;
  }

  engine.ensureContext();
  audioEl.src = src;
  audioEl.playbackRate = Number(document.getElementById("speedSelect")?.value || 1);
  audioEl.play().catch(() => {});

  if (track.media_type === "video" && track.video_url) {
    videoEl.src = track.video_url;
    videoEl.muted = true; // audio comes through Web Audio DSP graph!
    videoEl.currentTime = 0;
    videoEl.play().catch(() => {});
    setVizMode("video");
    openStage();
  } else {
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.load();
    if (engine.vizMode === "video") setVizMode("nebula");
  }

  // Update player UI
  document.getElementById("playerTitle").textContent = track.title;
  document.getElementById("playerArtist").textContent = `${track.artist || "AETHER // 2098"} · ${album?.title || ""}`;
  document.getElementById("stageTrackTitle").textContent = track.title;
  document.getElementById("stageTrackSub").textContent = `${project?.title || ""} · ${album?.title || ""}`;
  const cover = track.cover_url || album?.cover_url || project?.cover_url;
  document.getElementById("playerCover").innerHTML = cover
    ? `<img src="${esc(cover)}" alt="" />`
    : `<span class="cover-glyph">◈</span>`;
  document.getElementById("playerDownloadBtn").textContent = `⬇ Скачать · ${track.price_label || "500 ₸"}`;

  syncFavBadge();
  sendTrackEvent(track.id, "play").then((r) => {
    if (r?.plays_count) track.plays_count = r.plays_count;
  });

  // Highlight active row
  document.querySelectorAll(".track-row").forEach((r) => {
    r.classList.toggle("playing", r.dataset.trackId === track.id);
    const btn = r.querySelector(".track-play-btn");
    if (btn) btn.textContent = r.dataset.trackId === track.id ? "⏸" : "▶";
  });
}

function togglePlayPause(forcePlay) {
  if (!state.currentTrack) {
    if (state.tracks.length) playTrackById(state.tracks[0].id, state.tracks);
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

function playNext() {
  if (!state.queue.length) return;
  const next = (state.currentIndex + 1) % state.queue.length;
  playTrackById(state.queue[next].id, state.queue);
}

function playPrev() {
  if (!state.queue.length) return;
  const prev = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
  playTrackById(state.queue[prev].id, state.queue);
}

audioEl.addEventListener("play", () => {
  document.getElementById("playPauseBtn").textContent = "⏸";
});
audioEl.addEventListener("pause", () => {
  document.getElementById("playPauseBtn").textContent = "▶";
});
audioEl.addEventListener("ended", () => playNext());
audioEl.addEventListener("timeupdate", () => {
  const cur = audioEl.currentTime || 0;
  const dur = audioEl.duration || state.currentTrack?.duration_sec || 0;
  document.getElementById("playerTime").textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
  const pct = dur > 0 ? (cur / dur) * 100 : 0;
  document.getElementById("playerProgressFill").style.width = `${pct}%`;
  if (videoEl.src && Math.abs(videoEl.currentTime - cur) > 0.45) {
    videoEl.currentTime = cur;
  }
});

document.getElementById("playPauseBtn").addEventListener("click", () => togglePlayPause());
document.getElementById("nextBtn").addEventListener("click", () => playNext());
document.getElementById("prevBtn").addEventListener("click", () => playPrev());
document.getElementById("playerFavBtn").addEventListener("click", () => {
  if (state.currentTrack) toggleFavorite(state.currentTrack.id);
});
document.getElementById("volumeSlider").addEventListener("input", (e) => {
  audioEl.volume = Number(e.target.value);
});
document.getElementById("playerProgressWrap").addEventListener("click", (e) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  if (audioEl.duration) {
    audioEl.currentTime = ratio * audioEl.duration;
    if (videoEl.src) videoEl.currentTime = audioEl.currentTime;
  }
});

// ==================== STAGE / DSP CONTROLS ====================
function openStage() {
  document.getElementById("stageOverlay").classList.remove("hidden");
}
function closeStage() {
  document.getElementById("stageOverlay").classList.add("hidden");
}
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

document.getElementById("openStageBtn").addEventListener("click", openStage);
document.getElementById("stageCloseBtn").addEventListener("click", closeStage);
document.getElementById("stageOverlay").addEventListener("click", (e) => {
  if (e.target.id === "stageOverlay") closeStage();
});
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
document.querySelectorAll("input[data-ambient]").forEach((inp) => {
  inp.addEventListener("input", () => engine.setAmbient(inp.dataset.ambient, inp.value));
});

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
    (t.lyrics ? t.lyrics : "") +
    (t.description ? `\n\n—\n${t.description}` : "") ||
    "Текст для этого трека ещё не добавлен.";
  document.getElementById("lyricsDrawer").classList.remove("hidden");
}
document.getElementById("openLyricsBtn").addEventListener("click", () => openLyrics());
document.getElementById("lyricsCloseBtn").addEventListener("click", () => {
  document.getElementById("lyricsDrawer").classList.add("hidden");
});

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
document.getElementById("reqModalClose").addEventListener("click", () => {
  document.getElementById("requestModal").classList.add("hidden");
});
document.getElementById("requestModal").addEventListener("click", (e) => {
  if (e.target.id === "requestModal") document.getElementById("requestModal").classList.add("hidden");
});
document.getElementById("playerDownloadBtn").addEventListener("click", () => {
  if (!state.currentTrack) { showToast("Сначала выберите трек"); return; }
  openRequestModal({
    type: "download_track",
    itemId: state.currentTrack.id,
    title: `Трек: ${state.currentTrack.title}`,
    listedPrice: state.currentTrack.price_label || "500 ₸",
    allowCustomPrice: true,
  });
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
function renderTrackRow(tr, queueList) {
  const isPlaying = state.currentTrack?.id === tr.id && !audioEl.paused;
  const isFav = state.favorites.has(tr.id);
  return `
    <div class="track-row ${state.currentTrack?.id === tr.id ? "playing" : ""}" data-track-id="${tr.id}">
      <button class="track-play-btn" data-play-id="${tr.id}" title="Слушать">${isPlaying ? "⏸" : "▶"}</button>
      <div class="track-main">
        <div class="track-title-line">
          <span class="track-name">${tr.track_number ? `${tr.track_number}. ` : ""}${esc(tr.title)}</span>
          ${tr.media_type === "video" ? `<span class="track-type-pill">🎬 VIDEO</span>` : ""}
          ${tr.frequency_tag ? `<span class="track-freq-pill">${esc(tr.frequency_tag)}</span>` : ""}
        </div>
        <div class="track-sub">
          <span>${esc(tr.artist || "AETHER // 2098")}</span>
          ${tr.duration_sec ? `<span>${fmtTime(tr.duration_sec)}</span>` : ""}
          <span>▶ ${tr.plays_count || 0}</span>
        </div>
      </div>
      <div class="track-actions">
        <button class="icon-btn fav-btn ${isFav ? "active" : ""}" data-fav-id="${tr.id}" title="В избранное">${isFav ? "♥" : "♡"}</button>
        ${tr.lyrics || tr.description ? `<button class="icon-btn" data-lyrics-id="${tr.id}" title="Текст и история">📜</button>` : ""}
        <button class="icon-btn" data-share-id="${tr.id}" title="Скопировать ссылку на трек">🔗</button>
        <button class="dl-price-btn" data-dl-id="${tr.id}">⬇ Скачать · ${esc(tr.price_label || "500 ₸")}</button>
      </div>
    </div>
  `;
}

function bindTrackRowEvents(container, queueList) {
  container.querySelectorAll("[data-play-id]").forEach((b) => {
    b.addEventListener("click", () => {
      const id = b.dataset.playId;
      if (state.currentTrack?.id === id) togglePlayPause();
      else playTrackById(id, queueList);
    });
  });
  container.querySelectorAll("[data-fav-id]").forEach((b) => {
    b.addEventListener("click", () => toggleFavorite(b.dataset.favId));
  });
  container.querySelectorAll("[data-lyrics-id]").forEach((b) => {
    b.addEventListener("click", () => {
      const tr = state.tracks.find((x) => x.id === b.dataset.lyricsId);
      openLyrics(tr);
    });
  });
  container.querySelectorAll("[data-share-id]").forEach((b) => {
    b.addEventListener("click", () => {
      const url = `${location.origin}${location.pathname}#track/${b.dataset.shareId}`;
      navigator.clipboard?.writeText(url).then(() => showToast("Ссылка на трек скопирована!")).catch(() => showToast(url));
    });
  });
  container.querySelectorAll("[data-dl-id]").forEach((b) => {
    b.addEventListener("click", () => {
      const tr = state.tracks.find((x) => x.id === b.dataset.dlId);
      if (!tr) return;
      openRequestModal({
        type: "download_track",
        itemId: tr.id,
        title: `Трек: ${tr.title}`,
        listedPrice: tr.price_label || "500 ₸",
        allowCustomPrice: true,
      });
    });
  });
}

function renderHome() {
  applyTheme("#00f0ff", "#8b5cf6");
  const s = state.settings;
  const q = state.searchQuery.trim().toLowerCase();

  if (q) {
    const matchedTracks = state.tracks.filter((t) =>
      (t.title + " " + t.artist + " " + t.frequency_tag + " " + t.lyrics).toLowerCase().includes(q)
    );
    const matchedAlbums = state.albums.filter((a) =>
      (a.title + " " + a.description + " " + a.genre).toLowerCase().includes(q)
    );
    mainShell.innerHTML = `
      <div class="sec-head" style="margin-top:0;">
        <div>
          <h2 class="sec-title">Поиск: «${esc(state.searchQuery)}»</h2>
          <p class="sec-sub">Найдено треков: ${matchedTracks.length}, альбомов: ${matchedAlbums.length}</p>
        </div>
        <button class="btn-neon btn-sm btn-ghost" id="clearSearchBtn">Сбросить поиск ✕</button>
      </div>
      ${matchedTracks.length ? `<div class="tracklist">${matchedTracks.map((t) => renderTrackRow(t, matchedTracks)).join("")}</div>` : `<div class="empty-state">Ничего не найдено по этому запросу</div>`}
    `;
    mainShell.querySelector("#clearSearchBtn").addEventListener("click", () => {
      state.searchQuery = "";
      document.getElementById("globalSearchInput").value = "";
      renderCurrentRoute();
    });
    bindTrackRowEvents(mainShell, matchedTracks);
    return;
  }

  mainShell.innerHTML = `
    <section class="hero-card">
      <div class="hero-kicker">◈ ${esc(s.tagline || "НЕЙРОЗВУКОВАЯ ВСЕЛЕННАЯ БУДУЩЕГО")}</div>
      <h1 class="hero-title">${esc(s.site_name || "AETHER // 2098")}</h1>
      <p class="hero-sub">${esc(s.hero_subtitle || "")}</p>
      <div class="hero-actions">
        <button class="btn-neon btn-primary" id="heroPlayAllBtn">▶ Запустить поток</button>
        <button class="btn-neon btn-ghost" id="heroOpenStageBtn">🌌 Визуализатор & 8D DSP</button>
        <a href="#orders" class="btn-neon btn-ghost">✨ Заказать песню или альбом</a>
      </div>
      <div class="hero-stats">
        <div><strong>${state.projects.length}</strong> Проектов</div>
        <div><strong>${state.albums.length}</strong> Альбомов</div>
        <div><strong>${state.tracks.length}</strong> Аудио / Видео треков</div>
        <div><strong>STREAM ONLY</strong> Защита от скачивания</div>
      </div>
    </section>

    <div class="sec-head">
      <div>
        <h2 class="sec-title">ПРОЕКТЫ ВСЕЛЕННОЙ</h2>
        <p class="sec-sub">Каждый проект имеет собственную световую атмосферу, альбомы и многотомные хроники</p>
      </div>
    </div>

    <div class="projects-grid">
      ${state.projects.map((p) => {
        const albs = state.albums.filter((a) => a.project_id === p.id);
        const trCount = state.tracks.filter((t) => albs.some((a) => a.id === t.album_id)).length;
        return `
          <a href="#project/${esc(p.slug)}" class="holo-card" style="--card-accent:${esc(p.accent_color)};--card-accent-2:${esc(p.secondary_color)};">
            <div class="card-cover">
              ${p.cover_url ? `<img src="${esc(p.cover_url)}" alt="${esc(p.title)}" />` : `<div class="card-cover-glyph">${esc(p.title.slice(0, 6))}</div>`}
              <span class="card-badge">${esc(p.badge_text || "2098")}</span>
            </div>
            <div class="card-body">
              <h3 class="card-title">${esc(p.title)}</h3>
              <p class="card-sub">${esc(p.subtitle || p.description)}</p>
              <div class="card-meta-row">
                <span class="meta-tag">Альбомов: ${albs.length}</span>
                <span class="meta-tag">Треков: ${trCount}</span>
              </div>
            </div>
          </a>
        `;
      }).join("") || `<div class="empty-state">Проекты ещё не добавлены. Откройте Админку, чтобы создать первый проект.</div>`}
    </div>

    <div class="sec-head">
      <div>
        <h2 class="sec-title">ПОСЛЕДНИЕ ТРЕКИ В ЭФИРЕ</h2>
        <p class="sec-sub">Слушайте онлайн в высоком качестве · Нажмите «Скачать» или «Сцена & DSP» для полного погружения</p>
      </div>
    </div>
    <div class="tracklist">
      ${state.tracks.slice(0, 8).map((t) => renderTrackRow(t, state.tracks)).join("")}
    </div>
  `;

  mainShell.querySelector("#heroPlayAllBtn")?.addEventListener("click", () => {
    if (state.tracks.length) playTrackById(state.tracks[0].id, state.tracks);
  });
  mainShell.querySelector("#heroOpenStageBtn")?.addEventListener("click", openStage);
  bindTrackRowEvents(mainShell, state.tracks);
}

function renderProject(slug) {
  const project = state.projects.find((p) => p.slug === slug || p.id === slug);
  if (!project) { renderHome(); return; }
  applyTheme(project.accent_color, project.secondary_color);
  const albums = state.albums.filter((a) => a.project_id === project.id);

  mainShell.innerHTML = `
    <div class="breadcrumb"><a href="#home">← Все проекты</a> <span>/</span> <span>${esc(project.title)}</span></div>
    <section class="hero-card" style="padding:30px;">
      <div class="hero-kicker">${esc(project.badge_text || "ПРОЕКТ 2098")}</div>
      <h1 class="hero-title">${esc(project.title)}</h1>
      <p class="hero-sub">${esc(project.description || project.subtitle)}</p>
    </section>

    <div class="sec-head">
      <div>
        <h2 class="sec-title">АЛЬБОМЫ ПРОЕКТА (${albums.length})</h2>
        <p class="sec-sub">Выберите альбом для прослушивания, просмотра томов или покупки</p>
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
                ${a.genre ? `<span class="meta-tag">${esc(a.genre)}</span>` : ""}
              </div>
            </div>
            <div class="card-footer">
              <a href="#album/${a.id}" class="btn-neon btn-sm btn-primary" style="flex:1;">Открыть</a>
              <button class="btn-neon btn-sm btn-ghost buy-alb-btn" data-id="${a.id}">Купить · ${esc(a.price_label || "4 900 ₸")}</button>
            </div>
          </div>
        `;
      }).join("") || `<div class="empty-state">В этом проекте пока нет альбомов</div>`}
    </div>
  `;

  mainShell.querySelectorAll(".buy-alb-btn").forEach((b) => b.addEventListener("click", () => {
    const a = albums.find((x) => x.id === b.dataset.id);
    if (!a) return;
    openRequestModal({
      type: "buy_album",
      itemId: a.id,
      title: `Альбом: ${a.title}`,
      listedPrice: a.price_label || "4 900 ₸",
      allowCustomPrice: a.allow_custom_price !== false,
    });
  }));
}

function renderAlbum(albumId) {
  const album = state.albums.find((a) => a.id === albumId);
  if (!album) { renderHome(); return; }
  const project = state.projects.find((p) => p.id === album.project_id);
  if (project) applyTheme(project.accent_color, project.secondary_color);

  const volumes = state.volumes.filter((v) => v.album_id === album.id);
  const allAlbumTracks = state.tracks.filter((t) => t.album_id === album.id);

  let activeVolId = null;
  let visibleTracks = allAlbumTracks;
  if (album.use_volumes && volumes.length > 0) {
    activeVolId = state.activeVolumeByAlbum[album.id] || volumes[0].id;
    visibleTracks = allAlbumTracks.filter((t) => t.volume_id === activeVolId);
  }
  const activeVol = volumes.find((v) => v.id === activeVolId);

  mainShell.innerHTML = `
    <div class="breadcrumb">
      <a href="#home">Проекты</a> <span>/</span>
      ${project ? `<a href="#project/${esc(project.slug)}">${esc(project.title)}</a> <span>/</span>` : ""}
      <span>${esc(album.title)}</span>
    </div>

    <section class="hero-card" style="padding:28px;">
      <div class="hero-kicker">${esc(album.genre || "АЛЬБОМ")} ${album.frequency_tag ? `· ${esc(album.frequency_tag)}` : ""}</div>
      <h1 class="hero-title">${esc(album.title)}</h1>
      <p class="hero-sub">${esc(album.description)}</p>
      <div class="hero-actions">
        <button class="btn-neon btn-primary" id="playAlbumBtn">▶ Слушать ${activeVol ? `(${esc(activeVol.title)})` : "альбом"}</button>
        <button class="btn-neon btn-ghost" id="buyFullAlbumBtn">💿 Купить альбом · ${esc(album.price_label || "4 900 ₸")}</button>
        ${album.allow_custom_price !== false ? `<button class="btn-neon btn-ghost" id="offerPriceAlbumBtn">💬 Предложить свою цену</button>` : ""}
      </div>
    </section>

    ${album.use_volumes ? `
      <div class="sec-head" style="margin-bottom:8px;">
        <div>
          <h2 class="sec-title">ТОМА АЛЬБОМА (${volumes.length})</h2>
          <p class="sec-sub">Переключайтесь между томами — в каждом томе может быть 30+ композиций</p>
        </div>
        ${activeVol ? `<button class="btn-neon btn-sm btn-ghost" id="buyActiveVolBtn">📚 Купить ${esc(activeVol.title)} · ${esc(activeVol.price_label || "1 900 ₸")}</button>` : ""}
      </div>
      <div class="volumes-bar">
        ${volumes.map((v) => {
          const cnt = allAlbumTracks.filter((t) => t.volume_id === v.id).length;
          return `
            <button class="vol-tab ${v.id === activeVolId ? "active" : ""}" data-vol-id="${v.id}">
              <div class="vol-tab-title">${esc(v.title)}</div>
              <div class="vol-tab-meta">Треков: ${cnt} · ${esc(v.price_label || "")}</div>
            </button>
          `;
        }).join("")}
      </div>
      ${activeVol?.description ? `<p style="color:var(--muted);font-size:0.88rem;margin-bottom:16px;">${esc(activeVol.description)}</p>` : ""}
    ` : ""}

    <div class="tracklist">
      ${visibleTracks.map((t) => renderTrackRow(t, visibleTracks)).join("") || `<div class="empty-state">В этом разделе пока нет треков</div>`}
    </div>
  `;

  mainShell.querySelectorAll(".vol-tab").forEach((b) => b.addEventListener("click", () => {
    state.activeVolumeByAlbum[album.id] = b.dataset.volId;
    renderAlbum(album.id);
  }));
  mainShell.querySelector("#playAlbumBtn")?.addEventListener("click", () => {
    if (visibleTracks.length) playTrackById(visibleTracks[0].id, visibleTracks);
  });
  mainShell.querySelector("#buyFullAlbumBtn")?.addEventListener("click", () => {
    openRequestModal({
      type: "buy_album",
      itemId: album.id,
      title: `Альбом: ${album.title}`,
      listedPrice: album.price_label || "4 900 ₸",
      allowCustomPrice: album.allow_custom_price !== false,
    });
  });
  mainShell.querySelector("#offerPriceAlbumBtn")?.addEventListener("click", () => {
    openRequestModal({
      type: "custom_price",
      itemId: album.id,
      title: `Альбом: ${album.title}`,
      listedPrice: album.price_label || "4 900 ₸",
      allowCustomPrice: true,
      defaultCustomPrice: true,
    });
  });
  mainShell.querySelector("#buyActiveVolBtn")?.addEventListener("click", () => {
    if (!activeVol) return;
    openRequestModal({
      type: "buy_volume",
      itemId: activeVol.id,
      title: `${album.title} — ${activeVol.title}`,
      listedPrice: activeVol.price_label || "1 900 ₸",
      allowCustomPrice: true,
    });
  });

  bindTrackRowEvents(mainShell, visibleTracks);
}

function renderOrders() {
  applyTheme("#00f0ff", "#ec4899");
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
        <div class="holo-card" style="--card-accent:${esc(pkg.accent_color || "#00f0ff")};">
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
              <span class="meta-tag" style="color:#fff;">💎 ${esc(pkg.price_label)}</span>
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
    openRequestModal({
      type: "custom_order",
      title: "Индивидуальный заказ (своя идея)",
      listedPrice: "Обсуждается индивидуально",
      allowCustomPrice: true,
      commentHint: "Опишите вашу идею, повод, настроение, имена или любимый стиль музыки...",
    });
  });

  mainShell.querySelectorAll(".order-pkg-btn").forEach((b) => b.addEventListener("click", () => {
    const pkg = state.orderPackages.find((x) => x.id === b.dataset.id);
    if (!pkg) return;
    openRequestModal({
      type: "custom_order",
      itemId: pkg.id,
      title: `Заказ: ${pkg.title}`,
      listedPrice: pkg.price_label,
      allowCustomPrice: true,
      commentHint: "Для кого песня, какие имена/истории упомянуть, желаемый стиль и срок...",
    });
  }));
}

function renderFavorites() {
  const favTracks = state.tracks.filter((t) => state.favorites.has(t.id));
  mainShell.innerHTML = `
    <div class="sec-head" style="margin-top:0;">
      <div>
        <h2 class="sec-title">♥ ИЗБРАННОЕ (${favTracks.length})</h2>
        <p class="sec-sub">Ваша личная подборка треков в Эфире 2098</p>
      </div>
      ${favTracks.length ? `<button class="btn-neon btn-sm btn-primary" id="playFavsBtn">▶ Играть всё</button>` : ""}
    </div>
    <div class="tracklist">
      ${favTracks.map((t) => renderTrackRow(t, favTracks)).join("") || `<div class="empty-state">Нажмите ♡ рядом с любым треком, чтобы добавить его сюда</div>`}
    </div>
  `;
  mainShell.querySelector("#playFavsBtn")?.addEventListener("click", () => playTrackById(favTracks[0].id, favTracks));
  bindTrackRowEvents(mainShell, favTracks);
}

// ==================== ROUTER & INIT ====================
function setActiveNav(nav) {
  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.classList.toggle("active", el.dataset.nav === nav);
  });
}

function renderCurrentRoute() {
  const hash = (location.hash || "#home").replace(/^#/, "");
  const [route, param] = hash.split("/");

  if (route === "admin") {
    setActiveNav("admin");
    adminPanel.render(mainShell);
  } else if (route === "orders") {
    setActiveNav("orders");
    renderOrders();
  } else if (route === "favorites") {
    setActiveNav("favorites");
    renderFavorites();
  } else if (route === "project" && param) {
    setActiveNav("home");
    renderProject(decodeURIComponent(param));
  } else if (route === "album" && param) {
    setActiveNav("home");
    renderAlbum(decodeURIComponent(param));
  } else if (route === "track" && param) {
    setActiveNav("home");
    const tr = state.tracks.find((x) => x.id === param);
    if (tr) {
      if (tr.volume_id) state.activeVolumeByAlbum[tr.album_id] = tr.volume_id;
      renderAlbum(tr.album_id);
      setTimeout(() => playTrackById(tr.id, state.tracks.filter((x) => x.album_id === tr.album_id)), 150);
    } else {
      renderHome();
    }
  } else {
    setActiveNav("home");
    renderHome();
  }
}

document.getElementById("globalSearchInput").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  if ((location.hash || "#home") !== "#home") location.hash = "#home";
  else renderHome();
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
  document.title = `${d.settings.site_name || "AETHER // 2098"} — Нейрозвуковая Вселенная`;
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
