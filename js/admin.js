import { adminFetch, adminUploadFile } from "./api.js?v=20261219b";
import { SITE_PUBLIC_URL } from "./config.js?v=20261219b";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const RU_LAYOUT = "йцукенгшщзхъфывапролджэячсмитьбюё";
const EN_LAYOUT = "qwertyuiop[]asdfghjkl;'zxcvbnm,." + String.fromCharCode(96);

// Same normalization as the server: invisible chars, spaces, "Ключ:",
// Russian keyboard layout, case-insensitive.
function normalizeAdminKey(raw) {
  let k = String(raw || "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
    .replace(/^[\s\u00A0]*(?:ключ\s*:?\s*)?/i, "")
    .replace(/[\s\u00A0]+/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-");
  if (/[а-яё]/i.test(k)) {
    k = [...k].map((ch) => {
      const i = RU_LAYOUT.indexOf(ch.toLowerCase());
      if (i < 0) return ch;
      const mm = EN_LAYOUT[i];
      return ch !== ch.toLowerCase() ? mm.toUpperCase() : mm;
    }).join("");
  }
  return k.toUpperCase();
}

function loginErrorText(err, typed) {
  if (err && err.network) return "❌ Нет связи с сервером. Проверьте интернет (или отключите VPN/блокировщик) и нажмите «Войти» ещё раз.";
  if (err && err.status === 401) {
    const hasCyr = /[а-яё]/i.test(typed || "");
    return "❌ Неверный ключ. Проверьте, что введён ключ AS77799" + (hasCyr ? " (в поле есть русские буквы — переключите клавиатуру на английскую)" : "") + ". Регистр и пробелы не важны.";
  }
  return "❌ Ошибка входа: " + ((err && err.message) || "неизвестная ошибка");
}

function slugify(s) {
  const map = {
    а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",
    н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"h",ц:"ts",ч:"ch",ш:"sh",щ:"sch",
    ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya"
  };
  return String(s || "")
    .toLowerCase()
    .split("")
    .map((c) => map[c] ?? c)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "project-" + Date.now().toString(36);
}

const THEME_PRESETS = [
  { name: "Тёплое Золото", accent: "#e8c088", secondary: "#b87333", key: "warm-gold" },
  { name: "Песок и Бронза", accent: "#d69b54", secondary: "#8b3a2b", key: "sand-bronze" },
  { name: "Янтарь и Мёд", accent: "#f0c36d", secondary: "#9c6644", key: "amber-mystic" },
  { name: "Терракота", accent: "#e08e6d", secondary: "#7c3f2c", key: "terracotta" },
  { name: "Шампань Эспрессо", accent: "#f5dbb0", secondary: "#8f5629", key: "champagne" },
];

export class AetherAdmin {
  constructor({ onDataChanged, onToast }) {
    this.onDataChanged = onDataChanged;
    this.onToast = onToast;
    this.adminKey = localStorage.getItem("aether_admin_key") || sessionStorage.getItem("aether_admin_key") || "";
    this.tab = "projects";
    this.projectFilter = "all";
    this.newProjectSection = "music";
    this.data = null;
    this.editing = { project: null, album: null, volume: null, track: null, orderPkg: null };
    this.selectedAlbumForVolumes = "";
    this.trackFilterAlbum = "";
    this.reqFilterStatus = "all";
  }

  async render(container) {
    this.container = container;
    if (!this.adminKey) {
      this._renderLogin();
      return;
    }
    if (!this.data) {
      container.innerHTML = `<div class="loading-holo"><div class="holo-ring"></div><p>ЗАГРУЗКА АДМИН-ПАНЕЛИ...</p></div>`;
      try {
        this.data = await adminFetch("/admin/bootstrap", this.adminKey);
      } catch (err) {
        this.adminKey = "";
        localStorage.removeItem("aether_admin_key");
        sessionStorage.removeItem("aether_admin_key");
        this._renderLogin(err && err.status === 401 ? "Сохранённый вход устарел (ключ был изменён). Введите текущий ключ администратора." : loginErrorText(err, ""));
        return;
      }
    }
    this._renderDashboard();
  }

  async reload() {
    this.data = await adminFetch("/admin/bootstrap", this.adminKey);
    await this.onDataChanged?.();
    this._renderDashboard();
  }

  _renderLogin(initialMsg = "") {
    this.container.innerHTML = `
      <div class="admin-shell notranslate" translate="no" style="max-width:500px;margin:36px auto;">
        <div class="hero-kicker">ДОСТУП ВЛАДЕЛЬЦА // AETHER 2098</div>
        <h2 class="sec-title" style="margin-bottom:10px;">Панель управления</h2>
        <p class="sec-sub" style="margin-bottom:20px;">Вставьте ключ администратора (лишние пробелы убираются автоматически) для управления проектами, картинками, ссылками, альбомами, томами, загрузкой аудио/видео и заявками.</p>
        <form id="adminLoginForm" class="holo-form">
          <div class="form-row">
            <label>Ключ администратора</label>
            <div style="display:flex;gap:8px;align-items:center;">
              <input type="password" id="adminKeyInput" name="aether_admin_key" required placeholder="Введите ключ" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" lang="en" translate="no" class="notranslate" style="flex:1;" />
              <button type="button" class="btn-neon btn-sm btn-ghost" id="toggleKeyVisBtn" title="Показать или скрыть ключ">👁</button>
            </div>
          </div>
          <label class="switch-label">
            <input type="checkbox" id="rememberKeyChk" checked />
            <span>Запомнить вход на этом устройстве</span>
          </label>
          <button type="submit" class="btn-neon btn-primary" id="adminLoginSubmit">Войти в админку</button>
          <div class="form-status ${initialMsg ? "err" : ""}" id="adminLoginStatus" role="alert" aria-live="polite">${esc(initialMsg)}</div>
          <p class="sec-sub" style="margin-top:12px;font-size:0.8rem;">Регистр букв не важен. Если не пускает — нажмите 👁 и проверьте, что в поле именно ключ.</p>
        </form>
      </div>
    `;

    const inp = this.container.querySelector("#adminKeyInput");
    const visBtn = this.container.querySelector("#toggleKeyVisBtn");
    visBtn.addEventListener("click", () => {
      inp.type = inp.type === "password" ? "text" : "password";
      visBtn.textContent = inp.type === "password" ? "👁" : "🙈";
    });

    this.container.querySelector("#adminLoginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const typed = inp.value;
      const key = normalizeAdminKey(inp.value);
      const st = this.container.querySelector("#adminLoginStatus");
      const btn = this.container.querySelector("#adminLoginSubmit");
      if (!key) {
        st.className = "form-status err";
        st.textContent = "Введите ключ администратора";
        return;
      }
      btn.disabled = true;
      st.className = "form-status";
      st.textContent = "Проверка ключа...";
      try {
        await adminFetch("/admin/verify", key, { method: "POST" });
        this.adminKey = key;
        if (this.container.querySelector("#rememberKeyChk").checked) {
          localStorage.setItem("aether_admin_key", key);
        }
        sessionStorage.setItem("aether_admin_key", key);
        this.data = null;
        this.onToast?.("Добро пожаловать в админку!");
        await this.render(this.container);
      } catch (err) {
        st.className = "form-status err";
        st.textContent = loginErrorText(err, typed);
        btn.disabled = false;
        inp.focus();
        inp.select();
      }
    });
  }

  _renderDashboard() {
    const newLeads = (this.data.requests || []).filter((r) => r.status === "new").length;
    this.container.innerHTML = `
      <div class="admin-shell">
        <div class="sec-head" style="margin-top:0;">
          <div>
            <div class="hero-kicker">КОМАНДНЫЙ ЦЕНТР // AETHER 2098</div>
            <h2 class="sec-title">Управление платформой</h2>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn-neon btn-sm btn-ghost" id="admRefreshBtn">↻ Обновить</button>
            <a href="#home" class="btn-neon btn-sm btn-ghost">↗ На витрину</a>
            <button class="btn-neon btn-sm btn-danger" id="admLogoutBtn">Выйти</button>
          </div>
        </div>

        <div class="admin-tabs">
          <button class="admin-tab ${this.tab === "projects" ? "active" : ""}" data-tab="projects">🌌 Проекты / Книги (${this.data.projects.length})</button>
          <button class="admin-tab ${this.tab === "albums" ? "active" : ""}" data-tab="albums">💿 Альбомы и Тома (${this.data.albums.length})</button>
          <button class="admin-tab ${this.tab === "prices" ? "active" : ""}" data-tab="prices">💲 Цены</button>
          <button class="admin-tab ${this.tab === "tracks" ? "active" : ""}" data-tab="tracks">🎵 Треки & Загрузка (${this.data.tracks.length})</button>
          <button class="admin-tab ${this.tab === "orders" ? "active" : ""}" data-tab="orders">✨ Заказ песен (${this.data.order_packages.length})</button>
          <button class="admin-tab ${this.tab === "requests" ? "active" : ""}" data-tab="requests">📩 Заявки ${newLeads ? `(${newLeads} новых)` : `(${this.data.requests.length})`}</button>
          <button class="admin-tab ${this.tab === "settings" ? "active" : ""}" data-tab="settings">⚙ Настройки & Telegram</button>
        </div>

        <div id="adminTabBody"></div>
      </div>
    `;

    this.container.querySelectorAll(".admin-tab").forEach((b) => {
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab;
        this._renderDashboard();
      });
    });
    this.container.querySelector("#admRefreshBtn").addEventListener("click", () => this.reload());
    this.container.querySelector("#admLogoutBtn").addEventListener("click", () => {
      this.adminKey = "";
      this.data = null;
      localStorage.removeItem("aether_admin_key");
      sessionStorage.removeItem("aether_admin_key");
      this._renderLogin();
    });

    const body = this.container.querySelector("#adminTabBody");
    if (this.tab === "projects") this._renderProjectsTab(body);
    else if (this.tab === "albums") this._renderAlbumsTab(body);
    else if (this.tab === "prices") this._renderPricesTab(body);
    else if (this.tab === "tracks") this._renderTracksTab(body);
    else if (this.tab === "orders") this._renderOrdersTab(body);
    else if (this.tab === "requests") this._renderRequestsTab(body);
    else if (this.tab === "settings") this._renderSettingsTab(body);
  }

  _isBookProject(projectId) {
    const p = this.data.projects.find((x) => x.id === projectId);
    return Boolean(p && p.section === "audiobook");
  }
  _isBookAlbum(albumId) {
    const a = this.data.albums.find((x) => x.id === albumId);
    return Boolean(a && this._isBookProject(a.project_id));
  }
  _projLabel(p) { return (p && p.section === "audiobook" ? "📚 " : "🎵 ") + (p ? p.title : ""); }

  // ==================== 1. PROJECTS (with Cover Upload Preview & External URL) ====================
  _renderProjectsTab(el) {
    const p = this.editing.project;
    el.innerHTML = `
      <div class="admin-split">
        <div class="admin-box">
          <h3 style="margin-bottom:14px;">${p ? (p.section === "audiobook" ? "Редактировать аудиокнигу" : "Редактировать проект") : "Новый проект / книга"}</h3>
          <form id="projForm" class="holo-form">
            <div class="form-row"><label>Раздел *</label>
              <select name="section" id="projSectionSel">
                <option value="music" ${(p ? p.section !== "audiobook" : this.newProjectSection !== "audiobook") ? "selected" : ""}>🎵 Музыкальный проект</option>
                <option value="audiobook" ${(p ? p.section === "audiobook" : this.newProjectSection === "audiobook") ? "selected" : ""}>📚 Аудиокнига</option>
              </select>
            </div>
            <div class="form-row"><label>Название проекта / книги *</label><input type="text" name="title" required value="${esc(p?.title || "")}" placeholder="ПРО ФЕДОТА-СТРЕЛЬЦА" /></div>
            <div class="form-row"><label>Подзаголовок</label><input type="text" name="subtitle" value="${esc(p?.subtitle || "")}" placeholder="Музыкальная сказка · 5 томов" /></div>
            <div class="form-row"><label>Описание</label><textarea name="description" rows="3">${esc(p?.description || "")}</textarea></div>

            <!-- Prominent Cover Image Upload with Preview -->
            <div class="form-row">
              <label>🖼 Картинка / Обложка проекта или книги</label>
              <div class="cover-preview-box">
                <div class="cover-preview-thumb" id="projCoverThumb">
                  ${p?.cover_url ? `<img src="${esc(p.cover_url)}" alt="" />` : "Нет фото"}
                </div>
                <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                  <button type="button" class="btn-neon btn-sm btn-gold-link" id="projCoverPickBtn">⬆ Загрузить картинку с устройства</button>
                  <input type="file" id="projCoverFile" accept="image/*" class="hidden" />
                  <span id="projCoverStatus" style="font-size:0.74rem;color:var(--muted);">JPG, PNG, WebP · загружается в Supabase Storage</span>
                </div>
              </div>
              <input type="url" name="cover_url" id="projCoverUrl" value="${esc(p?.cover_url || "")}" placeholder="или вставьте прямую ссылку https://..." />
            </div>

            <!-- External Site Link -->
            <div class="form-grid-2">
              <div class="form-row">
                <label>🌐 Ссылка на сайт проекта (необязательно)</label>
                <input type="url" name="external_url" value="${esc(p?.external_url || "")}" placeholder="https://avtomaster24bot-lab.github.io/..." />
              </div>
              <div class="form-row">
                <label>Текст кнопки ссылки</label>
                <input type="text" name="external_url_label" value="${esc(p?.external_url_label || "Открыть сайт проекта")}" />
              </div>
            </div>

            <div class="form-grid-2">
              <div class="form-row"><label>Бейдж (на обложке)</label><input type="text" name="badge_text" value="${esc(p?.badge_text || "2098")}" /></div>
              <div class="form-row"><label>Порядок (sort)</label><input type="number" name="sort_order" value="${p?.sort_order ?? 0}" /></div>
            </div>

            <div class="form-row">
              <label>Тёплая цветовая палитра проекта</label>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
                ${THEME_PRESETS.map((t) => `<button type="button" class="btn-neon btn-sm preset-btn" data-a="${t.accent}" data-s="${t.secondary}" style="border-color:${t.accent};">${t.name}</button>`).join("")}
              </div>
              <div class="form-grid-2">
                <input type="color" name="accent_color" value="${esc(p?.accent_color || "#e8c088")}" style="height:38px;width:100%;border-radius:8px;border:1px solid var(--border);background:transparent;" />
                <input type="color" name="secondary_color" value="${esc(p?.secondary_color || "#b87333")}" style="height:38px;width:100%;border-radius:8px;border:1px solid var(--border);background:transparent;" />
              </div>
            </div>

            <label class="switch-label"><input type="checkbox" name="is_published" ${p?.is_published !== false ? "checked" : ""} /> <span>Опубликован на витрине</span></label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="submit" class="btn-neon btn-primary">${p ? "Сохранить проект" : "Создать проект"}</button>
              ${p ? `<button type="button" class="btn-neon btn-ghost" id="projCancelBtn">Отмена</button>` : ""}
            </div>
          </form>
        </div>

        <div class="admin-list">
          <div class="admin-filter-pills">
            <button type="button" class="btn-neon btn-sm btn-ghost proj-filter ${this.projectFilter === "all" ? "active" : ""}" data-f="all">Все (${this.data.projects.length})</button>
            <button type="button" class="btn-neon btn-sm btn-ghost proj-filter ${this.projectFilter === "music" ? "active" : ""}" data-f="music">🎵 Музыка (${this.data.projects.filter((x) => x.section !== "audiobook").length})</button>
            <button type="button" class="btn-neon btn-sm btn-ghost proj-filter ${this.projectFilter === "audiobook" ? "active" : ""}" data-f="audiobook">📚 Аудиокниги (${this.data.projects.filter((x) => x.section === "audiobook").length})</button>
          </div>
          ${this.data.projects.filter((item) => this.projectFilter === "all" || (item.section || "music") === this.projectFilter).map((item) => `
            <div class="admin-item" style="border-left:4px solid ${esc(item.accent_color)};">
              <div style="display:flex;align-items:center;gap:12px;min-width:220px;flex:1;">
                <div class="cover-preview-thumb" style="width:64px;height:42px;">
                  ${item.cover_url ? `<img src="${esc(item.cover_url)}" alt="" />` : "◈"}
                </div>
                <div>
                  <strong>${item.section === "audiobook" ? "📚" : "🎵"} ${esc(item.title)}</strong> <span class="meta-tag">${esc(item.badge_text)}</span>
                  <span class="meta-tag">${item.section === "audiobook" ? "Аудиокнига" : "Музыка"}</span>
                  ${item.is_published ? "" : `<span class="meta-tag" style="color:var(--danger);">Скрыт</span>`}
                  <div style="font-size:0.8rem;color:var(--muted);margin-top:3px;">${esc(item.subtitle)}</div>
                  ${item.external_url ? `<div style="font-size:0.74rem;color:var(--accent);margin-top:2px;">🌐 ${esc(item.external_url)}</div>` : ""}
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn-neon btn-sm btn-ghost edit-proj" data-id="${item.id}">Изменить</button>
                <button class="btn-neon btn-sm btn-danger del-proj" data-id="${item.id}">Удалить</button>
              </div>
            </div>
          `).join("") || `<div class="empty-state">Проектов пока нет</div>`}
        </div>
      </div>
    `;

    const form = el.querySelector("#projForm");
    el.querySelectorAll(".proj-filter").forEach((b) => b.addEventListener("click", () => {
      this.projectFilter = b.dataset.f;
      this._renderDashboard();
    }));
    el.querySelectorAll(".preset-btn").forEach((b) => {
      b.addEventListener("click", () => {
        form.accent_color.value = b.dataset.a;
        form.secondary_color.value = b.dataset.s;
      });
    });

    const coverUrlInp = el.querySelector("#projCoverUrl");
    const coverThumb = el.querySelector("#projCoverThumb");
    const coverFile = el.querySelector("#projCoverFile");
    const coverStatus = el.querySelector("#projCoverStatus");

    el.querySelector("#projCoverPickBtn").addEventListener("click", () => coverFile.click());
    coverUrlInp.addEventListener("input", () => {
      const u = coverUrlInp.value.trim();
      coverThumb.innerHTML = u ? `<img src="${esc(u)}" alt="" />` : "Нет фото";
    });
    coverFile.addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        coverStatus.textContent = "Загрузка картинки 0%...";
        const url = await adminUploadFile(f, "covers", this.adminKey, (pct) => {
          coverStatus.textContent = `Загрузка картинки ${pct}%...`;
        });
        coverUrlInp.value = url;
        coverThumb.innerHTML = `<img src="${esc(url)}" alt="" />`;
        coverStatus.textContent = "✓ Картинка загружена! Нажмите «Сохранить проект».";
        this.onToast?.("Обложка проекта загружена!");
      } catch (err) {
        coverStatus.textContent = "Ошибка: " + err.message;
        this.onToast?.(err.message, true);
      }
    });

    el.querySelector("#projCancelBtn")?.addEventListener("click", () => { this.editing.project = null; this._renderDashboard(); });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        section: fd.get("section") === "audiobook" ? "audiobook" : "music",
        title: fd.get("title").toString().trim(),
        slug: p ? p.slug : slugify(fd.get("title")),
        subtitle: fd.get("subtitle").toString().trim(),
        description: fd.get("description").toString().trim(),
        badge_text: fd.get("badge_text").toString().trim() || "2098",
        sort_order: Number(fd.get("sort_order")) || 0,
        accent_color: fd.get("accent_color").toString(),
        secondary_color: fd.get("secondary_color").toString(),
        cover_url: fd.get("cover_url").toString().trim(),
        external_url: fd.get("external_url").toString().trim(),
        external_url_label: fd.get("external_url_label").toString().trim() || "Открыть сайт проекта",
        is_published: form.is_published.checked,
      };
      try {
        await adminFetch("/admin/crud", this.adminKey, {
          method: "POST",
          body: p ? { entity: "projects", action: "update", id: p.id, data: payload } : { entity: "projects", action: "create", data: payload },
        });
        this.editing.project = null;
        this.onToast?.(p ? "Проект обновлён" : "Проект создан");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    });

    el.querySelectorAll(".edit-proj").forEach((b) => b.addEventListener("click", () => {
      this.editing.project = this.data.projects.find((x) => x.id === b.dataset.id);
      this._renderDashboard();
    }));
    el.querySelectorAll(".del-proj").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить проект вместе со всеми его альбомами, томами и треками?")) return;
      try {
        await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "projects", action: "delete", id: b.dataset.id } });
        this.onToast?.("Проект удалён");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    }));
  }

  // ==================== 2. ALBUMS & VOLUMES ====================
  _renderAlbumsTab(el) {
    const a = this.editing.album;
    const ev = this.editing.volume;
    const projOptions = this.data.projects.map((p) => `<option value="${p.id}" ${(a?.project_id || "") === p.id ? "selected" : ""}>${esc(this._projLabel(p))}</option>`).join("");
    const activeAlbumId = this.selectedAlbumForVolumes || a?.id || this.data.albums.find((x) => x.use_volumes)?.id || "";
    const activeAlbum = this.data.albums.find((x) => x.id === activeAlbumId);
    const vols = this.data.volumes.filter((v) => v.album_id === activeAlbumId);

    el.innerHTML = `
      <div class="admin-split">
        <div class="admin-box">
          <h3 style="margin-bottom:14px;">${a ? "Редактировать альбом" : "Новый альбом"}</h3>
          <form id="albumForm" class="holo-form">
            <div class="form-row"><label>Проект *</label><select name="project_id" required>${projOptions}</select></div>
            <div class="form-row"><label>Название альбома *</label><input type="text" name="title" required value="${esc(a?.title || "")}" placeholder="Название альбома" /></div>
            <div class="form-row"><label>Описание</label><textarea name="description" rows="2">${esc(a?.description || "")}</textarea></div>
            <div class="form-grid-3">
              <div class="form-row"><label>Жанр</label><input type="text" name="genre" value="${esc(a?.genre || "")}" /></div>
              <div class="form-row"><label>Настроение</label><input type="text" name="mood" value="${esc(a?.mood || "")}" /></div>
              <div class="form-row"><label>Частота / Тег</label><input type="text" name="frequency_tag" value="${esc(a?.frequency_tag || "")}" /></div>
            </div>
            <div class="form-grid-2">
              <div class="form-row"><label>💲 Цена альбома (в долларах)</label><input type="text" name="price_label" value="${esc(a?.price_label || "30$")}" placeholder="30$" /></div>
              <div class="form-row"><label>Год</label><input type="number" name="year" value="${a?.year || 2026}" /></div>
            </div>
            <div class="form-row">
              <label>Обложка альбома (URL или файл)</label>
              <input type="url" name="cover_url" id="albCoverUrl" value="${esc(a?.cover_url || "")}" placeholder="https://..." />
              <input type="file" id="albCoverFile" accept="image/*" style="font-size:0.8rem;" />
            </div>
            <label class="switch-label">
              <input type="checkbox" name="use_volumes" ${a?.use_volumes ? "checked" : ""} />
              <span><strong>Включить ТОМА</strong> (Том 1, Том 2, ... по 30+ песен в каждом)</span>
            </label>
            <label class="switch-label">
              <input type="checkbox" name="allow_custom_price" ${a?.allow_custom_price !== false ? "checked" : ""} />
              <span>Разрешить кнопку «Предложить свою цену»</span>
            </label>
            <label class="switch-label">
              <input type="checkbox" name="is_published" ${a?.is_published !== false ? "checked" : ""} />
              <span>Опубликован</span>
            </label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="submit" class="btn-neon btn-primary">${a ? "Сохранить альбом" : "Создать альбом"}</button>
              ${a ? `<button type="button" class="btn-neon btn-ghost" id="albCancelBtn">Отмена</button>` : ""}
            </div>
          </form>
        </div>

        <div style="display:flex;flex-direction:column;gap:20px;">
          <div class="admin-list">
            ${this.data.albums.map((item) => {
              const proj = this.data.projects.find((p) => p.id === item.project_id);
              const vCount = this.data.volumes.filter((v) => v.album_id === item.id).length;
              const tCount = this.data.tracks.filter((t) => t.album_id === item.id).length;
              return `
                <div class="admin-item">
                  <div>
                    <strong>${esc(item.title)}</strong>
                    <span class="meta-tag">${esc(proj ? this._projLabel(proj) : "—")}</span>
                    <span class="meta-tag">${item.use_volumes ? `Тома: ${vCount}` : "Без томов"}</span>
                    <span class="meta-tag">Треков: ${tCount}</span>
                    <span class="meta-tag">${esc(item.price_label)}</span>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    ${item.use_volumes ? `<button class="btn-neon btn-sm btn-ghost manage-vols" data-id="${item.id}">📚 Тома</button>` : ""}
                    <button class="btn-neon btn-sm btn-ghost edit-alb" data-id="${item.id}">Изменить</button>
                    <button class="btn-neon btn-sm btn-danger del-alb" data-id="${item.id}">Удалить</button>
                  </div>
                </div>
              `;
            }).join("") || `<div class="empty-state">Альбомов пока нет</div>`}
          </div>

          ${activeAlbum && activeAlbum.use_volumes ? `
            <div class="admin-box">
              <h3 style="margin-bottom:10px;">📚 Тома альбома «${esc(activeAlbum.title)}»</h3>
              ${ev ? '<p style="font-size:0.82rem;color:var(--accent);margin-bottom:8px;">Редактирование: Том ' + ev.volume_number + ' — ' + esc(ev.title) + '</p>' : ""}
              <form id="volForm" class="holo-form" style="margin-bottom:14px;">
                <div class="form-grid-3">
                  <div class="form-row"><label>№ тома</label><input type="number" name="volume_number" value="${ev ? ev.volume_number : vols.length + 1}" required /></div>
                  <div class="form-row"><label>Название тома *</label><input type="text" name="title" required value="${esc(ev?.title || "")}" placeholder="Том VI — ..." /></div>
                  <div class="form-row"><label>💲 Цена тома ($)</label><input type="text" name="price_label" value="${esc(ev?.price_label || "7$")}" placeholder="7$" /></div>
                </div>
                <div class="form-row"><label>Описание тома</label><input type="text" name="description" value="${esc(ev?.description || "")}" placeholder="Краткое описание тома..." /></div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;"><button type="submit" class="btn-neon btn-sm btn-primary">${ev ? "Сохранить том" : "+ Добавить том"}</button>${ev ? '<button type="button" class="btn-neon btn-sm btn-ghost" id="volCancelBtn">Отмена</button>' : ""}</div>
              </form>
              <div class="admin-list">
                ${vols.map((v) => `
                  <div class="admin-item">
                    <div><strong>Том ${v.volume_number}: ${esc(v.title)}</strong> <span class="meta-tag">${esc(v.price_label)}</span> <span class="meta-tag">Треков: ${this.data.tracks.filter((t) => t.volume_id === v.id).length}</span></div>
                    <div style="display:flex;gap:6px;"><button class="btn-neon btn-sm btn-ghost edit-vol" data-id="${v.id}">💲 Изменить / цена</button><button class="btn-neon btn-sm btn-danger del-vol" data-id="${v.id}">Удалить том</button></div>
                  </div>
                `).join("") || `<div style="color:var(--muted);font-size:0.85rem;">Добавьте первый том для этого альбома</div>`}
              </div>
            </div>
          ` : ""}
        </div>
      </div>
    `;

    const form = el.querySelector("#albumForm");
    el.querySelector("#albCoverFile").addEventListener("change", async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        this.onToast?.("Загрузка обложки...");
        el.querySelector("#albCoverUrl").value = await adminUploadFile(f, "covers", this.adminKey);
        this.onToast?.("Готово!");
      } catch (err) { this.onToast?.(err.message, true); }
    });
    el.querySelector("#albCancelBtn")?.addEventListener("click", () => { this.editing.album = null; this._renderDashboard(); });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const priceLabel = fd.get("price_label").toString().trim() || "30$";
      const payload = {
        project_id: fd.get("project_id").toString(),
        title: fd.get("title").toString().trim(),
        description: fd.get("description").toString().trim(),
        genre: fd.get("genre").toString().trim(),
        mood: fd.get("mood").toString().trim(),
        frequency_tag: fd.get("frequency_tag").toString().trim(),
        price_label: priceLabel,
        price_kzt: parseInt(priceLabel.replace(/[^0-9]/g, ""), 10) || 0,
        year: Number(fd.get("year")) || 2026,
        cover_url: fd.get("cover_url").toString().trim(),
        use_volumes: form.use_volumes.checked,
        allow_custom_price: form.allow_custom_price.checked,
        is_published: form.is_published.checked,
      };
      try {
        const res = await adminFetch("/admin/crud", this.adminKey, {
          method: "POST",
          body: a ? { entity: "albums", action: "update", id: a.id, data: payload } : { entity: "albums", action: "create", data: payload },
        });
        this.editing.album = null;
        if (payload.use_volumes && res.data?.id) this.selectedAlbumForVolumes = res.data.id;
        this.onToast?.(a ? "Альбом обновлён" : "Альбом создан");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    });

    el.querySelectorAll(".manage-vols").forEach((b) => b.addEventListener("click", () => {
      this.selectedAlbumForVolumes = b.dataset.id;
      this._renderDashboard();
    }));
    el.querySelectorAll(".edit-alb").forEach((b) => b.addEventListener("click", () => {
      this.editing.album = this.data.albums.find((x) => x.id === b.dataset.id);
      this.selectedAlbumForVolumes = b.dataset.id;
      this._renderDashboard();
    }));
    el.querySelectorAll(".del-alb").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить альбом и все его тома и треки?")) return;
      try {
        await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "albums", action: "delete", id: b.dataset.id } });
        this.onToast?.("Альбом удалён");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    }));

    el.querySelector("#volForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const volData = {
          volume_number: Number(fd.get("volume_number")) || 1,
          title: fd.get("title").toString().trim(),
          description: fd.get("description").toString().trim(),
          price_label: fd.get("price_label").toString().trim() || "7$",
          sort_order: Number(fd.get("volume_number")) || 1,
        };
        await adminFetch("/admin/crud", this.adminKey, {
          method: "POST",
          body: ev
            ? { entity: "volumes", action: "update", id: ev.id, data: volData }
            : { entity: "volumes", action: "create", data: { ...volData, album_id: activeAlbumId } },
        });
        this.editing.volume = null;
        this.onToast?.(ev ? "Том и цена сохранены" : "Том добавлен");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    });

    el.querySelectorAll(".edit-vol").forEach((b) => b.addEventListener("click", () => {
      this.editing.volume = this.data.volumes.find((x) => x.id === b.dataset.id);
      this.selectedAlbumForVolumes = activeAlbumId;
      this._renderDashboard();
    }));
    el.querySelector("#volCancelBtn")?.addEventListener("click", () => { this.editing.volume = null; this._renderDashboard(); });
    el.querySelectorAll(".del-vol").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить том? Треки останутся в альбоме без тома.")) return;
      try {
        await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "volumes", action: "delete", id: b.dataset.id } });
        this.onToast?.("Том удалён");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    }));
  }

  // ==================== 3. TRACKS & BATCH UPLOAD ====================
  _renderTracksTab(el) {
    const t = this.editing.track;
    const defaultAlbumId = t?.album_id || this.trackFilterAlbum || this.data.albums[0]?.id || "";
    const albumOpts = this.data.albums.map((a) => {
      const p = this.data.projects.find((x) => x.id === a.project_id);
      return `<option value="${a.id}" ${a.id === defaultAlbumId ? "selected" : ""}>${esc(p ? this._projLabel(p) : "")} → ${esc(a.title)} ${a.use_volumes ? "(с томами)" : "(без томов)"}</option>`;
    }).join("");

    const buildVolOpts = (albumId, selectedVolId) => {
      const alb = this.data.albums.find((a) => a.id === albumId);
      if (!alb || !alb.use_volumes) return `<option value="">Без тома (альбом без томов)</option>`;
      const vols = this.data.volumes.filter((v) => v.album_id === albumId);
      return `<option value="">— Выберите том —</option>` + vols.map((v) => `<option value="${v.id}" ${v.id === selectedVolId ? "selected" : ""}>Том ${v.volume_number}: ${esc(v.title)}</option>`).join("");
    };

    const filteredTracks = this.trackFilterAlbum
      ? this.data.tracks.filter((x) => x.album_id === this.trackFilterAlbum)
      : this.data.tracks;

    el.innerHTML = `
      <div class="admin-split">
        <div style="display:flex;flex-direction:column;gap:16px;">
          <div class="admin-box">
            <h3 style="margin-bottom:8px;">⚡ Массовая загрузка (до 30+ аудио/видео)</h3>
            <p style="font-size:0.8rem;color:var(--muted);margin-bottom:12px;">Выберите альбом и (если нужно) том — перетащите сразу 1, 15 или 30 файлов MP3/WAV/M4A/MP4.</p>
            <div class="holo-form">
              <div class="form-row"><label>Альбом</label><select id="batchAlbumSelect">${albumOpts}</select></div>
              <div class="form-row"><label>Том (если включён у альбома)</label><select id="batchVolSelect">${buildVolOpts(defaultAlbumId, "")}</select></div>
              <div class="form-grid-2">
                <div class="form-row"><label>💲 Цена за трек ($)</label><input type="text" id="batchPriceInput" value="3$" /></div>
                <div class="form-row"><label>Исполнитель</label><input type="text" id="batchArtistInput" value="Fedot Mag Music" /></div>
              </div>
              <div class="dropzone" id="batchDropzone">
                <div style="font-size:1.6rem;margin-bottom:6px;">☁️</div>
                <div><strong>Перетащите аудио/видео сюда</strong> или нажмите для выбора</div>
                <div style="font-size:0.76rem;color:var(--muted);margin-top:4px;">MP3, WAV, M4A, OGG, MP4, WebM (до 50 МБ на файл)</div>
                <input type="file" id="batchFileInput" multiple accept="audio/*,video/*" class="hidden" />
              </div>
              <div id="batchProgressWrap" class="hidden">
                <div id="batchProgressLabel" style="font-size:0.8rem;color:var(--accent);">Загрузка...</div>
                <div class="progress-track"><div class="progress-bar" id="batchProgressBar"></div></div>
              </div>
            </div>
          </div>

          <div class="admin-box">
            <h3 style="margin-bottom:12px;">${t ? "Редактировать трек" : "Добавить трек вручную / по URL"}</h3>
            <form id="trackForm" class="holo-form">
              <div class="form-row"><label>Альбом *</label><select name="album_id" id="trAlbumSel" required>${albumOpts}</select></div>
              <div class="form-row"><label>Том</label><select name="volume_id" id="trVolSel">${buildVolOpts(defaultAlbumId, t?.volume_id || "")}</select></div>
              <div class="form-grid-2">
                <div class="form-row"><label>Название трека *</label><input type="text" name="title" required value="${esc(t?.title || "")}" /></div>
                <div class="form-row"><label>№ трека</label><input type="number" name="track_number" value="${t?.track_number ?? (filteredTracks.length + 1)}" /></div>
              </div>
              <div class="form-grid-2">
                <div class="form-row"><label>Исполнитель</label><input type="text" name="artist" value="${esc(t?.artist || "Fedot Mag Music")}" /></div>
                <div class="form-row"><label>Тип медиа</label>
                  <select name="media_type">
                    <option value="audio" ${t?.media_type !== "video" ? "selected" : ""}>Аудио</option>
                    <option value="video" ${t?.media_type === "video" ? "selected" : ""}>Видео + Аудио</option>
                  </select>
                </div>
              </div>
              <div class="form-row">
                <label>URL Аудио (MP3/WAV) или загрузить</label>
                <input type="url" name="audio_url" id="trAudioUrl" value="${esc(t?.audio_url || "")}" placeholder="https://..." />
                <input type="file" id="trAudioFile" accept="audio/*" style="font-size:0.8rem;" />
              </div>
              <div class="form-row">
                <label>URL Видео (MP4/WebM) или загрузить (необязательно)</label>
                <input type="url" name="video_url" id="trVideoUrl" value="${esc(t?.video_url || "")}" placeholder="https://..." />
                <input type="file" id="trVideoFile" accept="video/*" style="font-size:0.8rem;" />
              </div>
              <div class="form-grid-3">
                <div class="form-row"><label>💲 Цена трека ($)</label><input type="text" name="price_label" value="${esc(t?.price_label || "3$")}" placeholder="3$" /></div>
                <div class="form-row"><label>Частота / Тег</label><input type="text" name="frequency_tag" value="${esc(t?.frequency_tag || "")}" /></div>
                <div class="form-row"><label>Режим превью (секунд, 0 или пусто — полностью бесплатно)</label><input type="number" name="preview_seconds" min="0" value="${t?.preview_seconds > 0 ? t.preview_seconds : ""}" placeholder="0 (бесплатно)" /></div>
              </div>
              <div class="form-row"><label>Текст песни / история</label><textarea name="lyrics" rows="3">${esc(t?.lyrics || "")}</textarea></div>
              <div class="admin-track-cards" style="border:1px dashed rgba(232,192,136,0.4);border-radius:12px;padding:12px;margin:6px 0 10px;">
                <div style="font-weight:700;margin-bottom:8px;">📋 Карточка трека и доп. кнопка (раскрываются под треком на сайте)</div>
                <div class="form-row"><label>Название кнопки карточки (напр. «Паспорт трека» / «Подробнее»)</label><input type="text" name="details_label" maxlength="60" value="${esc(t?.details_label || "")}" placeholder="Паспорт" /></div>
                <div class="form-row"><label>Карточка трека (Номер, Том, Название, Идея, Источник, Тип...)</label><textarea name="details_text" rows="6" placeholder="Номер: I-01
Том: I. Сон машины
Название: Машина
Идея: ...">${esc(t?.details_text || "")}</textarea><small style="color:var(--muted);">Каждая строка «Ключ: Значение» — ключ выделяется. Пусто = кнопка не показывается.</small></div>
                <div class="form-row"><label>Название доп. кнопки (напр. «Практика» / «Описание»)</label><input type="text" name="action_label" maxlength="60" value="${esc(t?.action_label || "")}" placeholder="Описание" /></div>
                <div class="form-row"><label>Текст доп. кнопки (Практика, Вопрос, описание...)</label><textarea name="action_text" rows="6" placeholder="Практика: ...

Вопрос: ...">${esc(t?.action_text || "")}</textarea><small style="color:var(--muted);">Пусто = доп. кнопка не показывается.</small></div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="submit" class="btn-neon btn-primary">${t ? "Сохранить трек" : "Добавить трек"}</button>
                ${t ? `<button type="button" class="btn-neon btn-ghost" id="trCancelBtn">Отмена</button>` : ""}
              </div>
            </form>
          </div>
        </div>

        <div>
          <div class="form-row" style="margin-bottom:12px;">
            <select id="filterTrackAlbum">
              <option value="">Все альбомы (${this.data.tracks.length} треков)</option>
              ${this.data.albums.map((a) => `<option value="${a.id}" ${this.trackFilterAlbum === a.id ? "selected" : ""}>${this._isBookAlbum(a.id) ? "📚 " : ""}${esc(a.title)}</option>`).join("")}
            </select>
          </div>
          <div class="admin-list">
            ${filteredTracks.map((tr) => {
              const alb = this.data.albums.find((a) => a.id === tr.album_id);
              const vol = this.data.volumes.find((v) => v.id === tr.volume_id);
              return `
                <div class="admin-item">
                  <div>
                    <strong>#${tr.track_number} ${esc(tr.title)}</strong>
                    ${tr.media_type === "video" ? `<span class="track-type-pill">VIDEO</span>` : ""}
                    ${!tr.audio_url && !tr.video_url ? `<span class="meta-tag" style="color:var(--danger);">Нет MP3</span>` : ""}
                    <span class="meta-tag">${esc(alb?.title || "—")}</span>
                    ${vol ? `<span class="meta-tag">Том ${vol.volume_number}</span>` : ""}
                    <span class="meta-tag">${esc(tr.price_label)}</span>
                    <span class="meta-tag">▶ ${tr.plays_count || 0}</span>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn-neon btn-sm btn-ghost tg-pub-track" data-id="${tr.id}">📢 В канал</button>
                    <button class="btn-neon btn-sm btn-ghost edit-tr" data-id="${tr.id}">Изменить</button>
                    <button class="btn-neon btn-sm btn-danger del-tr" data-id="${tr.id}">Удалить</button>
                  </div>
                </div>
              `;
            }).join("") || `<div class="empty-state">Треков пока нет</div>`}
          </div>
        </div>
      </div>
    `;

    const batchAlb = el.querySelector("#batchAlbumSelect");
    const batchVol = el.querySelector("#batchVolSelect");
    batchAlb.addEventListener("change", () => { batchVol.innerHTML = buildVolOpts(batchAlb.value, ""); });
    const trAlb = el.querySelector("#trAlbumSel");
    const trVol = el.querySelector("#trVolSel");
    trAlb.addEventListener("change", () => { trVol.innerHTML = buildVolOpts(trAlb.value, ""); });
    el.querySelector("#filterTrackAlbum").addEventListener("change", (e) => { this.trackFilterAlbum = e.target.value; this._renderDashboard(); });

    const dz = el.querySelector("#batchDropzone");
    const fileIn = el.querySelector("#batchFileInput");
    dz.addEventListener("click", () => fileIn.click());
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("dragover"); if (e.dataTransfer.files?.length) handleBatchFiles(Array.from(e.dataTransfer.files)); });
    fileIn.addEventListener("change", () => { if (fileIn.files?.length) handleBatchFiles(Array.from(fileIn.files)); });

    const handleBatchFiles = async (files) => {
      const albumId = batchAlb.value;
      if (!albumId) { this.onToast?.("Сначала создайте альбом", true); return; }
      const volId = batchVol.value || null;
      const priceLabel = el.querySelector("#batchPriceInput").value.trim() || "3$";
      const artist = el.querySelector("#batchArtistInput").value.trim() || "Fedot Mag Music";
      const wrap = el.querySelector("#batchProgressWrap");
      const label = el.querySelector("#batchProgressLabel");
      const bar = el.querySelector("#batchProgressBar");
      wrap.classList.remove("hidden");
      const existingCount = this.data.tracks.filter((x) => x.album_id === albumId && (volId ? x.volume_id === volId : true)).length;
      let done = 0;

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const isVideo = f.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(f.name);
        const cleanTitle = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
        label.textContent = `Загрузка ${i + 1}/${files.length}: ${f.name}`;
        try {
          const url = await adminUploadFile(f, isVideo ? "video" : "audio", this.adminKey, (pct) => {
            bar.style.width = Math.round(((i + pct / 100) / files.length) * 100) + "%";
          });
          await adminFetch("/admin/crud", this.adminKey, {
            method: "POST",
            body: {
              entity: "tracks", action: "create",
              data: {
                album_id: albumId, volume_id: volId, track_number: existingCount + i + 1,
                title: cleanTitle, artist, media_type: isVideo ? "video" : "audio",
                audio_url: url, video_url: isVideo ? url : "", price_label: priceLabel, is_published: true,
              },
            },
          });
          done++;
        } catch (err) { this.onToast?.(`Ошибка ${f.name}: ${err.message}`, true); }
      }
      bar.style.width = "100%";
      label.textContent = `Загружено ${done} из ${files.length} файлов!`;
      this.onToast?.(`Добавлено треков: ${done}`);
      await this.reload();
    };

    el.querySelector("#trAudioFile").addEventListener("change", async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { this.onToast?.("Загрузка аудио..."); el.querySelector("#trAudioUrl").value = await adminUploadFile(f, "audio", this.adminKey); this.onToast?.("Аудио загружено!"); }
      catch (err) { this.onToast?.(err.message, true); }
    });
    el.querySelector("#trVideoFile").addEventListener("change", async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        this.onToast?.("Загрузка видео...");
        const url = await adminUploadFile(f, "video", this.adminKey);
        el.querySelector("#trVideoUrl").value = url;
        if (!el.querySelector("#trAudioUrl").value) el.querySelector("#trAudioUrl").value = url;
        this.onToast?.("Видео загружено!");
      } catch (err) { this.onToast?.(err.message, true); }
    });

    el.querySelector("#trCancelBtn")?.addEventListener("click", () => { this.editing.track = null; this._renderDashboard(); });
    el.querySelector("#trackForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        album_id: fd.get("album_id").toString(),
        volume_id: fd.get("volume_id").toString() || null,
        track_number: Number(fd.get("track_number")) || 1,
        title: fd.get("title").toString().trim(),
        artist: fd.get("artist").toString().trim() || "Fedot Mag Music",
        media_type: fd.get("media_type").toString(),
        audio_url: fd.get("audio_url").toString().trim(),
        video_url: fd.get("video_url").toString().trim(),
        price_label: fd.get("price_label").toString().trim() || "3$",
        frequency_tag: fd.get("frequency_tag").toString().trim(),
        preview_seconds: (() => { const n = Math.floor(Number(fd.get("preview_seconds"))); return Number.isFinite(n) && n > 0 ? n : null; })(),
        lyrics: fd.get("lyrics").toString(),
        details_label: (fd.get("details_label") || "").toString().trim() || null,
        details_text: (fd.get("details_text") || "").toString().trim() || null,
        action_label: (fd.get("action_label") || "").toString().trim() || null,
        action_text: (fd.get("action_text") || "").toString().trim() || null,
        is_published: true,
      };
      try {
        await adminFetch("/admin/crud", this.adminKey, {
          method: "POST",
          body: t ? { entity: "tracks", action: "update", id: t.id, data: payload } : { entity: "tracks", action: "create", data: payload },
        });
        this.editing.track = null;
        this.onToast?.(t ? "Трек обновлён" : "Трек добавлен");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    });

    el.querySelectorAll(".edit-tr").forEach((b) => b.addEventListener("click", () => {
      this.editing.track = this.data.tracks.find((x) => x.id === b.dataset.id);
      this._renderDashboard();
    }));
    el.querySelectorAll(".del-tr").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить этот трек?")) return;
      try { await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "tracks", action: "delete", id: b.dataset.id } }); this.onToast?.("Трек удалён"); await this.reload(); }
      catch (err) { this.onToast?.(err.message, true); }
    }));
    el.querySelectorAll(".tg-pub-track").forEach((b) => b.addEventListener("click", async () => {
      try {
        const res = await adminFetch("/admin/telegram-preview", this.adminKey, { method: "POST", body: { track_id: b.dataset.id, site_url: SITE_PUBLIC_URL } });
        if (res.sent) this.onToast?.("Тизер опубликован в Telegram-канал!");
        else { await navigator.clipboard?.writeText(res.caption.replace(/<[^>]+>/g, "")).catch(() => {}); this.onToast?.(res.note || "Текст тизера скопирован"); }
      } catch (err) { this.onToast?.(err.message, true); }
    }));
  }

  // ==================== 4. ORDER PACKAGES ====================
  _renderOrdersTab(el) {
    const o = this.editing.orderPkg;
    el.innerHTML = `
      <div class="admin-split">
        <div class="admin-box">
          <h3 style="margin-bottom:12px;">${o ? "Редактировать тему заказа" : "Новая тема для заказа песни"}</h3>
          <form id="ordForm" class="holo-form">
            <div class="form-grid-2">
              <div class="form-row"><label>Эмодзи-иконка</label><input type="text" name="icon" value="${esc(o?.icon || "🎵")}" /></div>
              <div class="form-row"><label>💲 Цена ($)</label><input type="text" name="price_label" value="${esc(o?.price_label || "от 30$")}" placeholder="от 30$" /></div>
            </div>
            <div class="form-row"><label>Название темы *</label><input type="text" name="title" required value="${esc(o?.title || "")}" /></div>
            <div class="form-row"><label>Подзаголовок</label><input type="text" name="subtitle" value="${esc(o?.subtitle || "")}" /></div>
            <div class="form-row"><label>Описание</label><textarea name="description" rows="2">${esc(o?.description || "")}</textarea></div>
            <div class="form-row"><label>Идеи (каждая с новой строки)</label><textarea name="ideas" rows="4">${esc((o?.ideas || []).join("\n"))}</textarea></div>
            <div class="form-grid-2">
              <div class="form-row"><label>Срок</label><input type="text" name="turnaround" value="${esc(o?.turnaround || "2–3 дня")}" /></div>
              <div class="form-row"><label>Цвет акцента</label><input type="color" name="accent_color" value="${esc(o?.accent_color || "#e8c088")}" style="height:38px;width:100%;border-radius:8px;border:1px solid var(--border);background:transparent;" /></div>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="submit" class="btn-neon btn-primary">${o ? "Сохранить" : "Добавить тему"}</button>
              ${o ? `<button type="button" class="btn-neon btn-ghost" id="ordCancelBtn">Отмена</button>` : ""}
            </div>
          </form>
        </div>

        <div class="admin-list">
          ${this.data.order_packages.map((item) => `
            <div class="admin-item">
              <div><strong>${esc(item.icon)} ${esc(item.title)}</strong> <span class="meta-tag">${esc(item.price_label)}</span> <span class="meta-tag">${esc(item.turnaround)}</span></div>
              <div style="display:flex;gap:6px;">
                <button class="btn-neon btn-sm btn-ghost edit-ord" data-id="${item.id}">Изменить</button>
                <button class="btn-neon btn-sm btn-danger del-ord" data-id="${item.id}">Удалить</button>
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    el.querySelector("#ordCancelBtn")?.addEventListener("click", () => { this.editing.orderPkg = null; this._renderDashboard(); });
    el.querySelector("#ordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const ideas = fd.get("ideas").toString().split("\n").map((s) => s.trim()).filter(Boolean);
      const payload = {
        icon: fd.get("icon").toString().trim() || "🎵",
        title: fd.get("title").toString().trim(),
        subtitle: fd.get("subtitle").toString().trim(),
        description: fd.get("description").toString().trim(),
        ideas,
        turnaround: fd.get("turnaround").toString().trim(),
        price_label: fd.get("price_label").toString().trim(),
        accent_color: fd.get("accent_color").toString(),
        is_published: true,
      };
      try {
        await adminFetch("/admin/crud", this.adminKey, {
          method: "POST",
          body: o ? { entity: "order_packages", action: "update", id: o.id, data: payload } : { entity: "order_packages", action: "create", data: payload },
        });
        this.editing.orderPkg = null;
        this.onToast?.("Сохранено");
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    });
    el.querySelectorAll(".edit-ord").forEach((b) => b.addEventListener("click", () => { this.editing.orderPkg = this.data.order_packages.find((x) => x.id === b.dataset.id); this._renderDashboard(); }));
    el.querySelectorAll(".del-ord").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить тему?")) return;
      try { await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "order_packages", action: "delete", id: b.dataset.id } }); this.onToast?.("Удалено"); await this.reload(); }
      catch (err) { this.onToast?.(err.message, true); }
    }));
  }


  // ==================== PRICES (quick edit all prices in $) ====================
  _renderPricesTab(el) {
    const row = (entity, item, label, sub, val) => `
      <div class="admin-item price-row">
        <div style="flex:1;min-width:200px;"><strong>${esc(label)}</strong>${sub ? ` <span class="meta-tag">${esc(sub)}</span>` : ""}</div>
        <div style="display:flex;gap:6px;align-items:center;">
          <input type="text" class="price-inp" data-entity="${entity}" data-id="${item.id}" data-orig="${esc(val || "")}" value="${esc(val || "")}" placeholder="30$" style="width:130px;padding:7px 10px;border-radius:9px;background:rgba(245,219,176,0.07);border:1px solid var(--border);" />
          <button class="btn-neon btn-sm btn-primary price-save" data-entity="${entity}" data-id="${item.id}">Сохранить</button>
        </div>
      </div>`;
    const blocks = this.data.projects.map((p) => {
      const albs = this.data.albums.filter((a) => a.project_id === p.id);
      return `
        <div class="admin-box" style="margin-bottom:16px;">
          <h3 style="margin-bottom:10px;">${p.section === "audiobook" ? "📚" : "🌌"} ${esc(p.title)} ${p.section === "audiobook" ? '<span class="meta-tag">Аудиокнига</span>' : ""}</h3>
          ${albs.map((a) => {
            const vols = this.data.volumes.filter((v) => v.album_id === a.id).sort((x, y) => x.volume_number - y.volume_number);
            const trs = this.data.tracks.filter((t) => t.album_id === a.id);
            return `
              <div class="admin-list" style="margin-bottom:10px;">
                ${row("albums", a, "💿 Альбом: " + a.title, "кнопка «Купить альбом»", a.price_label)}
                ${vols.map((v) => {
                  const vt = trs.filter((t) => t.volume_id === v.id);
                  return row("volumes", v, "📚 " + v.title, "кнопка «Купить том»", v.price_label) +
                    vt.map((t) => row("tracks", t, "🎵 " + t.title, v.title + " · кнопка «Скачать»", t.price_label)).join("");
                }).join("")}
                ${trs.filter((t) => !a.use_volumes || !t.volume_id || !vols.some((v) => v.id === t.volume_id)).map((t) => row("tracks", t, "🎵 " + t.title, "кнопка «Скачать»", t.price_label)).join("")}
              </div>`;
          }).join("") || `<div class="empty-state">Нет альбомов</div>`}
        </div>`;
    }).join("");
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <div>
          <h3>💲 Все цены — быстрое редактирование</h3>
          <p class="sec-sub">Впишите цену в любом формате, например «30$», «7$» или «от 30$», и нажмите «Сохранить» (или Enter). Сайт сразу покажет новую цену.</p>
        </div>
        <button class="btn-neon btn-sm btn-ghost" id="priceSaveAllBtn">💾 Сохранить все изменённые</button>
      </div>
      ${blocks}
      <div class="admin-box">
        <h3 style="margin-bottom:10px;">✨ Темы заказа песен</h3>
        <div class="admin-list">${this.data.order_packages.map((o) => row("order_packages", o, (o.icon || "🎵") + " " + o.title, "заказ", o.price_label)).join("")}</div>
      </div>
    `;
    const save = async (entity, id, value) => {
      const data = { price_label: value };
      if (entity === "albums") data.price_kzt = parseInt(String(value).replace(/[^0-9]/g, ""), 10) || 0;
      await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity, action: "update", id, data } });
    };
    const findInp = (entity, id) => [...el.querySelectorAll(".price-inp")].find((i) => i.dataset.entity === entity && i.dataset.id === id);
    el.querySelectorAll(".price-save").forEach((b) => b.addEventListener("click", async () => {
      const inp = findInp(b.dataset.entity, b.dataset.id);
      const val = inp.value.trim();
      try {
        await save(b.dataset.entity, b.dataset.id, val);
        this.onToast?.("Цена сохранена: " + val);
        await this.reload();
      } catch (err) { this.onToast?.(err.message, true); }
    }));
    el.querySelectorAll(".price-inp").forEach((inp) => inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); el.querySelector(`.price-save[data-entity="${inp.dataset.entity}"][data-id="${inp.dataset.id}"]`)?.click(); }
    }));
    el.querySelector("#priceSaveAllBtn").addEventListener("click", async () => {
      const changed = [...el.querySelectorAll(".price-inp")].filter((i) => i.value.trim() !== i.dataset.orig);
      if (!changed.length) { this.onToast?.("Изменений нет"); return; }
      let ok = 0;
      for (const i of changed) {
        try { await save(i.dataset.entity, i.dataset.id, i.value.trim()); ok++; } catch (err) { this.onToast?.(err.message, true); }
      }
      this.onToast?.(`Сохранено цен: ${ok} из ${changed.length}`);
      await this.reload();
    });
  }

  // ==================== 5. REQUESTS / LEADS ====================
  _renderRequestsTab(el) {
    const typeLabels = {
      download_track: "⬇ Скачивание трека",
      buy_album: "💿 Покупка альбома",
      buy_volume: "📚 Покупка тома",
      custom_price: "💬 Своя цена",
      custom_order: "✨ Заказ песни/альбома",
    };
    const list = this.reqFilterStatus === "all" ? this.data.requests : this.data.requests.filter((r) => r.status === this.reqFilterStatus);

    el.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
        ${["all", "new", "in_progress", "done", "archived"].map((st) => `
          <button class="btn-neon btn-sm ${this.reqFilterStatus === st ? "btn-primary" : "btn-ghost"} req-flt" data-st="${st}">
            ${st === "all" ? "Все" : st === "new" ? "Новые" : st === "in_progress" ? "В работе" : st === "done" ? "Выполнено" : "Архив"}
          </button>
        `).join("")}
      </div>
      <div class="admin-list">
        ${list.map((r) => {
          const cleanTg = r.customer_contact.startsWith("@") ? r.customer_contact.slice(1) : "";
          return `
            <div class="admin-item" style="align-items:flex-start;">
              <div style="flex:1;min-width:240px;">
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                  <strong>${typeLabels[r.request_type] || r.request_type}</strong>
                  <span class="meta-tag">${esc(r.item_title)}</span>
                  ${r.listed_price ? `<span class="meta-tag">Цена: ${esc(r.listed_price)}</span>` : ""}
                  ${r.offered_price ? `<span class="meta-tag" style="color:var(--accent);">Предложено: ${esc(r.offered_price)}</span>` : ""}
                  ${r.telegram_sent ? `<span class="meta-tag" style="color:var(--success);">✓ В Telegram</span>` : ""}
                </div>
                <div style="font-size:0.84rem;margin-top:6px;"><strong>${esc(r.customer_name || "Клиент")}</strong> · Контакт: <strong>${esc(r.customer_contact)}</strong></div>
                ${r.comment ? `<div style="font-size:0.82rem;color:var(--muted);margin-top:4px;white-space:pre-wrap;">${esc(r.comment)}</div>` : ""}
                <div style="font-family:var(--font-mono);font-size:0.72rem;color:var(--muted);margin-top:6px;">${new Date(r.created_at).toLocaleString("ru-RU")}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                <select class="dsp-select req-status-sel" data-id="${r.id}">
                  <option value="new" ${r.status === "new" ? "selected" : ""}>Новая</option>
                  <option value="in_progress" ${r.status === "in_progress" ? "selected" : ""}>В работе</option>
                  <option value="done" ${r.status === "done" ? "selected" : ""}>Выполнено</option>
                  <option value="archived" ${r.status === "archived" ? "selected" : ""}>Архив</option>
                </select>
                ${cleanTg ? `<a href="https://t.me/${encodeURIComponent(cleanTg)}" target="_blank" rel="noopener" class="btn-neon btn-sm btn-ghost">Telegram ↗</a>` : ""}
                <button class="btn-neon btn-sm btn-danger del-req" data-id="${r.id}">✕</button>
              </div>
            </div>
          `;
        }).join("") || `<div class="empty-state">Заявок пока нет</div>`}
      </div>
    `;

    el.querySelectorAll(".req-flt").forEach((b) => b.addEventListener("click", () => { this.reqFilterStatus = b.dataset.st; this._renderDashboard(); }));
    el.querySelectorAll(".req-status-sel").forEach((s) => s.addEventListener("change", async () => {
      try { await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "requests", action: "update", id: s.dataset.id, data: { status: s.value } } }); this.onToast?.("Статус обновлён"); await this.reload(); }
      catch (err) { this.onToast?.(err.message, true); }
    }));
    el.querySelectorAll(".del-req").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить заявку?")) return;
      try { await adminFetch("/admin/crud", this.adminKey, { method: "POST", body: { entity: "requests", action: "delete", id: b.dataset.id } }); this.onToast?.("Заявка удалена"); await this.reload(); }
      catch (err) { this.onToast?.(err.message, true); }
    }));
  }

  // ==================== 6. SETTINGS & TELEGRAM ====================
  _renderSettingsTab(el) {
    const s = this.data.settings || {};
    el.innerHTML = `
      <div class="admin-box" style="max-width:760px;">
        <h3 style="margin-bottom:14px;">Настройки витрины, Голосового ИИ и Telegram-бота</h3>
        <form id="settingsForm" class="holo-form">
          <div class="form-grid-2">
            <div class="form-row"><label>Название платформы</label><input type="text" name="site_name" value="${esc(s.site_name || "AETHER // 2098")}" /></div>
            <div class="form-row"><label>Слоган (верхний бейдж)</label><input type="text" name="tagline" value="${esc(s.tagline || "")}" /></div>
          </div>
          <div class="form-row"><label>Описание на главном экране</label><textarea name="hero_subtitle" rows="2">${esc(s.hero_subtitle || "")}</textarea></div>
          <div class="form-row"><label>Голосовое приветствие (2098 AI)</label><textarea name="voice_greeting" rows="2">${esc(s.voice_greeting || "")}</textarea></div>
          <label class="switch-label"><input type="checkbox" name="voice_auto_enabled" ${s.voice_auto_enabled !== false ? "checked" : ""} /> <span>Включать голосовой ассистент автоматически при первом клике</span></label>
          <div class="form-row"><label>Подсказка по оплате (Kaspi / Telegram)</label><input type="text" name="kaspi_note" value="${esc(s.kaspi_note || "")}" /></div>

          <hr style="border:none;border-top:1px solid var(--border);margin:6px 0;" />
          <div class="hero-kicker" style="margin-bottom:4px;">TELEGRAM ИНТЕГРАЦИЯ ${this.data.has_bot_token ? "· ✓ БОТ ПОДКЛЮЧЁН" : "· НЕ ПОДКЛЮЧЁН"}</div>

          ${s.telegram_chat_id ? "" : `<div class="form-status err" style="margin-bottom:8px;">⚠️ Chat ID не указан: откройте @HermesAvtomaster24Bot в Telegram, нажмите «Запустить» (/start), затем нажмите «Найти мой Chat ID».</div>`}
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
            <button type="button" class="btn-neon btn-sm btn-ghost" id="tgFindChatBtn">🔎 Найти мой Chat ID</button>
            <span class="sec-sub" style="font-size:0.8rem;">${s.telegram_chat_id ? "✓ Ваш Telegram подключён — заявки приходят в @HermesAvtomaster24Bot. Ключ админки можно сменить там командой <code>/key НОВЫЙ_КЛЮЧ</code>." : "Сначала напишите боту @HermesAvtomaster24Bot команду /start"}</span>
          </div>
          <div class="form-grid-3">
            <div class="form-row"><label>Ваш Telegram username (без @)</label><input type="text" name="telegram_username" value="${esc(s.telegram_username || "GrifRift555")}" /></div>
            <div class="form-row"><label>Ваш Telegram Chat ID (для заявок)</label><input type="text" name="telegram_chat_id" value="${esc(s.telegram_chat_id || "")}" placeholder="например 123456789" /></div>
            <div class="form-row"><label>Telegram-канал для превью (@channel)</label><input type="text" name="telegram_channel" value="${esc(s.telegram_channel || "")}" placeholder="@my_music_channel" /></div>
          </div>
          <div class="form-row">
            <label>Telegram Bot Token (оставьте пустым, чтобы не менять текущий)</label>
            <input type="password" name="telegram_bot_token" placeholder="${this.data.has_bot_token ? "•••••••••• (сохранён на сервере)" : "123456:ABC-DEF..."}" autocomplete="new-password" />
          </div>
          <div class="form-row">
            <label>Сменить ключ администратора (необязательно, мин. 4 символа; регистр не важен)</label>
            <input type="password" name="new_admin_key" placeholder="Оставьте пустым, если не меняете" autocomplete="new-password" />
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button type="submit" class="btn-neon btn-primary">Сохранить настройки</button>
            <button type="button" class="btn-neon btn-ghost" id="tgTestBtn">📨 Отправить тест в Telegram</button>
          </div>
          <div class="form-status" id="settingsStatus"></div>
        </form>
      </div>
    `;

    const form = el.querySelector("#settingsForm");
    const st = el.querySelector("#settingsStatus");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const body = {
        site_name: fd.get("site_name").toString().trim(),
        tagline: fd.get("tagline").toString().trim(),
        hero_subtitle: fd.get("hero_subtitle").toString().trim(),
        voice_greeting: fd.get("voice_greeting").toString().trim(),
        voice_auto_enabled: form.voice_auto_enabled.checked,
        kaspi_note: fd.get("kaspi_note").toString().trim(),
        telegram_username: fd.get("telegram_username").toString().replace(/^@/, "").trim(),
        telegram_chat_id: fd.get("telegram_chat_id").toString().trim(),
        telegram_channel: fd.get("telegram_channel").toString().trim(),
      };
      const tok = fd.get("telegram_bot_token").toString().trim();
      if (tok) body.telegram_bot_token = tok;
      const newKey = normalizeAdminKey(fd.get("new_admin_key"));
      if (newKey) body.new_admin_key = newKey;

      try {
        await adminFetch("/admin/settings", this.adminKey, { method: "POST", body });
        if (newKey) {
          this.adminKey = newKey;
          localStorage.setItem("aether_admin_key", newKey);
          sessionStorage.setItem("aether_admin_key", newKey);
        }
        st.className = "form-status ok";
        st.textContent = "Настройки сохранены!";
        this.onToast?.("Настройки сохранены");
        await this.reload();
      } catch (err) { st.className = "form-status err"; st.textContent = err.message; }
    });

    el.querySelector("#tgFindChatBtn")?.addEventListener("click", async () => {
      st.className = "form-status";
      st.textContent = "Ищу ваш Chat ID...";
      try {
        const res = await adminFetch("/admin/telegram-find-chat", this.adminKey, { method: "POST", body: {} });
        form.telegram_chat_id.value = res.chat_id;
        st.className = "form-status ok";
        st.textContent = res.already_connected
          ? "✓ Ваш Telegram уже подключён (Chat ID " + res.chat_id + "). Заявки приходят в @HermesAvtomaster24Bot."
          : "Chat ID найден и сохранён: " + res.chat_id + (res.chat?.username ? " (@" + res.chat.username + ")" : "") + ". Нажмите «Отправить тест в Telegram».";
      } catch (err) {
        st.className = "form-status err";
        const msg = err.message || "";
        st.textContent = msg === "no_messages" ? "Сообщений боту пока нет. Откройте @HermesAvtomaster24Bot, нажмите «Запустить» (/start) и снова нажмите «Найти мой Chat ID»."
          : msg === "webhook" ? "Бот работает в режиме webhook, а Chat ID ещё не задан — впишите Chat ID вручную."
          : msg;
      }
    });

    el.querySelector("#tgTestBtn").addEventListener("click", async () => {
      st.className = "form-status";
      st.textContent = "Отправка тестового сообщения...";
      try {
        const res = await adminFetch("/admin/telegram-test", this.adminKey, {
          method: "POST",
          body: { chat_id: form.telegram_chat_id.value.trim(), telegram_bot_token: form.telegram_bot_token.value.trim() || undefined },
        });
        st.className = "form-status ok";
        st.textContent = res.ok ? "Тестовое сообщение отправлено в Telegram!" : (res.error || "Ошибка");
      } catch (err) { st.className = "form-status err"; st.textContent = err.message; }
    });
  }
}
