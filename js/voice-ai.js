// 2098 Russian Voice AI Interface (SpeechSynthesis + SpeechRecognition)

export class AetherVoiceAI {
  constructor(handlers) {
    this.handlers = handlers;
    this.enabled = localStorage.getItem("aether_voice_enabled") !== "false";
    this.greeted = false;
    this.listening = false;
    this.recognition = null;
    this.greetingText = "Добро пожаловать в Эфир две тысячи девяносто восемь. Голосовой интерфейс активен.";

    this.toggleBtn = document.getElementById("voiceToggleBtn");
    this.toggleLabel = document.getElementById("voiceToggleLabel");
    this.micBtn = document.getElementById("voiceMicBtn");
    this.hud = document.getElementById("voiceHud");
    this.hudStatus = document.getElementById("voiceHudStatus");
    this.hudClose = document.getElementById("voiceHudClose");

    this._syncButton();
    this.toggleBtn?.addEventListener("click", () => this.toggleVoice());
    this.micBtn?.addEventListener("click", () => this.toggleListening());
    this.hudClose?.addEventListener("click", () => this.stopListening());
  }

  configure(settings) {
    if (settings?.voice_greeting) this.greetingText = settings.voice_greeting;
    if (localStorage.getItem("aether_voice_enabled") === null && settings?.voice_auto_enabled === false) {
      this.enabled = false;
      this._syncButton();
    }
  }

  armAutoGreeting() {
    if (!this.enabled || this.greeted) return;
    const trigger = () => {
      if (this.greeted) return;
      this.greeted = true;
      window.removeEventListener("pointerdown", trigger);
      window.removeEventListener("keydown", trigger);
      if (this.enabled) this.speak(this.greetingText);
    };
    window.addEventListener("pointerdown", trigger, { once: true });
    window.addEventListener("keydown", trigger, { once: true });
  }

  _syncButton() {
    if (!this.toggleBtn) return;
    this.toggleBtn.classList.toggle("muted", !this.enabled);
    if (this.toggleLabel) this.toggleLabel.textContent = this.enabled ? "Голос: ВКЛ" : "Голос: ВЫКЛ";
  }

  toggleVoice(forceState) {
    this.enabled = typeof forceState === "boolean" ? forceState : !this.enabled;
    localStorage.setItem("aether_voice_enabled", String(this.enabled));
    this._syncButton();
    if (!this.enabled) {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      this.handlers.onToast?.("Голосовой ассистент отключён");
    } else {
      this.speak("Голосовой интерфейс Эфир 2098 включён.");
    }
  }

  speak(text) {
    if (!this.enabled || !text || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ru-RU";
      u.rate = 1.02;
      u.pitch = 0.96;
      const voices = window.speechSynthesis.getVoices();
      const ru = voices.find((v) => v.lang?.toLowerCase().startsWith("ru"));
      if (ru) u.voice = ru;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  toggleListening() {
    if (this.listening) { this.stopListening(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      this.handlers.onToast?.("Голосовой ввод поддерживается в Chrome / Edge / Android Chrome", true);
      return;
    }
    try {
      this.recognition = new SR();
      this.recognition.lang = "ru-RU";
      this.recognition.interimResults = true;
      this.recognition.maxAlternatives = 1;

      this.listening = true;
      this.micBtn?.classList.add("listening");
      this.hud?.classList.remove("hidden");
      if (this.hudStatus) this.hudStatus.textContent = "Слушаю команду...";

      this.recognition.onresult = (e) => {
        const res = e.results[e.results.length - 1];
        const transcript = (res[0]?.transcript || "").trim();
        if (this.hudStatus) this.hudStatus.textContent = `«${transcript}»`;
        if (res.isFinal && transcript) {
          this._handleCommand(transcript);
          setTimeout(() => this.stopListening(), 900);
        }
      };
      this.recognition.onerror = (e) => {
        if (this.hudStatus) this.hudStatus.textContent = `Ошибка микрофона: ${e.error}`;
        setTimeout(() => this.stopListening(), 1500);
      };
      this.recognition.onend = () => {
        this.listening = false;
        this.micBtn?.classList.remove("listening");
      };
      this.recognition.start();
    } catch (err) {
      this.handlers.onToast?.("Не удалось запустить микрофон: " + err.message, true);
      this.stopListening();
    }
  }

  stopListening() {
    this.listening = false;
    this.micBtn?.classList.remove("listening");
    this.hud?.classList.add("hidden");
    try { this.recognition?.stop(); } catch {}
  }

  _handleCommand(raw) {
    const cmd = raw.toLowerCase();
    const h = this.handlers;

    if (cmd.includes("тихо") || cmd.includes("выключи голос") || cmd.includes("отключи голос")) { this.toggleVoice(false); return; }
    if (cmd.includes("пауза") || cmd.includes("стоп") || cmd.includes("останови")) { h.onPause?.(); this.speak("Поток на паузе."); return; }
    if (cmd.includes("выключи фон") || cmd.includes("убери фон") || cmd.includes("сбрось природу")) { h.onClearAmbient?.(); this.speak("Звуки природы отключены."); return; }

    // Nature & Glucophone voice shortcuts
    if (cmd.includes("гроз") || cmd.includes("ливен")) { h.onAmbient?.("rain_storm", 60); this.speak("Включаю ливень и далёкую грозу."); return; }
    if (cmd.includes("дожд")) { h.onAmbient?.("rain_light", 60); this.speak("Включаю лёгкий тёплый дождь."); return; }
    if (cmd.includes("мор") || cmd.includes("прибо")) { h.onAmbient?.("sea", 60); this.speak("Включаю шум моря и прибоя."); return; }
    if (cmd.includes("рек")) { h.onAmbient?.("river", 60); this.speak("Включаю горную реку."); return; }
    if (cmd.includes("руче")) { h.onAmbient?.("brook", 60); this.speak("Включаю лесной ручеёк."); return; }
    if (cmd.includes("птиц")) { h.onAmbient?.("birds", 65); this.speak("Включаю пение лесных птиц."); return; }
    if (cmd.includes("ночн") || cmd.includes("сверч")) { h.onAmbient?.("night_forest", 60); this.speak("Включаю атмосферу ночного леса."); return; }
    if (cmd.includes("кост") || cmd.includes("камин")) { h.onAmbient?.("fireplace", 65); this.speak("Разжигаю уютный костёр."); return; }
    if (cmd.includes("глюкофон")) {
      const kind = cmd.includes("рассвет") ? "gluco_dawn" : cmd.includes("глубин") ? "gluco_deep" : "gluco_space";
      h.onAmbient?.(kind, 65);
      this.speak("Включаю медитативный глюкофон.");
      return;
    }
    if (cmd.includes("чаш")) { h.onAmbient?.("tibetan_bowl", 55); this.speak("Звучит тибетская чаша пятьсот двадцать восемь герц."); return; }

    if (cmd.includes("играй") || cmd.includes("включи") || cmd.includes("пуск") || cmd.includes("запусти")) {
      if (cmd.includes("8d") || cmd.includes("8 д") || cmd.includes("объём")) { h.on8D?.(true); this.speak("Пространственный 8D звук активирован."); return; }
      h.onPlay?.(); this.speak("Запускаю поток."); return;
    }
    if (cmd.includes("следующ") || cmd.includes("дальше")) { h.onNext?.(); return; }
    if (cmd.includes("предыдущ") || cmd.includes("назад")) { h.onPrev?.(); return; }
    if (cmd.includes("8d") || cmd.includes("8 д") || cmd.includes("объём")) {
      const on = h.onToggle8D?.();
      this.speak(on ? "Режим 8D включён." : "Режим 8D отключён.");
      return;
    }
    if (cmd.includes("таймер")) {
      const m = cmd.includes("60") ? 60 : cmd.includes("30") ? 30 : 15;
      h.onSleepTimer?.(m);
      this.speak(`Таймер сна установлен на ${m} минут.`);
      return;
    }
    if (cmd.includes("аудиокниг") || cmd.includes("аудио книг") || cmd.includes("книг")) { location.hash = "#audiobooks"; this.speak("Открываю раздел аудиокниг."); return; }
    if (cmd.includes("заказ") || cmd.includes("песн")) { location.hash = "#orders"; this.speak("Открываю раздел заказа песен и альбомов."); return; }
    if (cmd.includes("избран")) { location.hash = "#favorites"; this.speak("Открываю избранное."); return; }
    if (cmd.includes("админ")) { location.hash = "#admin"; this.speak("Открываю панель администратора."); return; }
    if (cmd.includes("проект") || cmd.includes("главн")) { location.hash = "#home"; this.speak("Возвращаю к проектам."); return; }
    if (cmd.includes("природ") || cmd.includes("микшер")) { h.onOpenAmbient?.(); this.speak("Открываю микшер звуков природы и глюкофонов."); return; }
    if (cmd.includes("сцен") || cmd.includes("визуал") || cmd.includes("видео")) { h.onOpenStage?.(); this.speak("Открываю голографическую сцену."); return; }
    if (cmd.startsWith("найди ") || cmd.startsWith("поиск ")) {
      const q = raw.replace(/^(найди|поиск)\s+/i, "").trim();
      h.onSearch?.(q);
      this.speak(`Ищу ${q}`);
      return;
    }
    h.onSearch?.(raw);
    this.speak(`Ищу в эфире: ${raw}`);
  }
}
