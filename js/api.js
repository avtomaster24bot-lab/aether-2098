import { SUPABASE_URL, SUPABASE_KEY, API_BASE } from "./config.js?v=20261219a";

async function restGet(table, query = "") {
  const url = `${SUPABASE_URL}/rest/v1/${table}?${query}`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
    },
  });
  if (!res.ok) throw new Error(`REST ${table}: ${res.status}`);
  return res.json();
}

export async function fetchPublicData() {
  const [projects, albums, volumes, tracks, orderPackages, settingsArr] = await Promise.all([
    restGet("aether_projects", "select=*&order=sort_order.asc,created_at.asc"),
    restGet("aether_albums", "select=*&order=sort_order.asc,created_at.asc"),
    restGet("aether_volumes", "select=*&order=volume_number.asc,sort_order.asc"),
    restGet("aether_tracks", "select=*&order=track_number.asc,created_at.asc"),
    restGet("aether_order_packages", "select=*&order=sort_order.asc,created_at.asc"),
    restGet("aether_settings", "select=*&id=eq.1"),
  ]);
  return {
    projects: projects || [],
    albums: albums || [],
    volumes: volumes || [],
    tracks: tracks || [],
    orderPackages: orderPackages || [],
    settings: (settingsArr && settingsArr[0]) || {
      site_name: "AETHER // 2098",
      tagline: "НЕЙРОЗВУКОВАЯ ВСЕЛЕННАЯ БУДУЩЕГО",
      hero_subtitle: "Авторские аудио- и видеопроекты, многотомные хроники и песни на заказ.",
      telegram_username: "GrifRift555",
      telegram_channel: "",
      voice_greeting: "Добро пожаловать в Эфир 2098.",
      voice_auto_enabled: true,
      kaspi_note: "Оплата через Kaspi-перевод после подтверждения в Telegram @GrifRift555",
    },
  };
}

export async function submitPublicRequest(payload) {
  const res = await fetch(`${API_BASE}/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || "Ошибка отправки заявки");
  return data;
}

export async function sendTrackEvent(trackId, event) {
  try {
    const res = await fetch(`${API_BASE}/track-event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ track_id: trackId, event }),
    });
    return await res.json();
  } catch {
    return null;
  }
}

function b64utf8(str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export async function adminFetch(path, adminKey, options = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      // base64(UTF-8): safe for any keyboard layout / characters
      "X-Admin-Key-B64": b64utf8(adminKey),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  } catch (netErr) {
    const e = new Error("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
    e.network = true;
    throw e;
  }
  const data = await res.json().catch(() => ({ ok: false, error: "Invalid JSON" }));
  if (!res.ok || !data.ok) {
    const e = new Error(data.error || `HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return data;
}

export async function adminUploadFile(file, folder, adminKey, onProgress) {
  const info = await adminFetch("/admin/upload-url", adminKey, {
    method: "POST",
    body: {
      filename: file.name,
      folder,
      contentType: file.type || "application/octet-stream",
    },
  });

  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", info.signedUrl, true);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-upsert", "true");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(file);
  });

  return info.publicUrl;
}
