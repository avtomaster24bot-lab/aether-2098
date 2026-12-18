// 2098 Pro DSP Audio Engine + Warm Gold Visualizer + 14-Sound Organic Nature & Glucophone Mixer

const EQ_PRESETS = {
  studio: { low: 0, mid: 0, high: 0 },
  bass: { low: 7.0, mid: -1.5, high: 2.0 },
  enigma: { low: 3.5, mid: 1.2, high: 4.8 },
  chill: { low: 2.8, mid: -1.5, high: -3.2 },
};

export const AMBIENT_SOUNDS = [
  { id: "rain_light", icon: "🌦", name: "Лёгкий дождь", desc: "Мягкий тёплый дождь" },
  { id: "rain_storm", icon: "⛈", name: "Ливень и гроза", desc: "Дождь с мягким громом" },
  { id: "sea", icon: "🌊", name: "Море и прибой", desc: "Накатывающие волны" },
  { id: "river", icon: "🏞", name: "Горная река", desc: "Ровный глубокий поток" },
  { id: "brook", icon: "💧", name: "Лесной ручеёк", desc: "Переливчатое журчание" },
  { id: "birds", icon: "🐦", name: "Пение птиц", desc: "Утренние лесные трели" },
  { id: "night_forest", icon: "🌙", name: "Ночной лес", desc: "Ветер в листве и сверчки" },
  { id: "fireplace", icon: "🔥", name: "Костёр / Камин", desc: "Уютный треск поленьев" },
  { id: "gluco_space", icon: "🛸", name: "Глюкофон «Космос»", desc: "Ханг 432 Гц · минор" },
  { id: "gluco_dawn", icon: "🌅", name: "Глюкофон «Рассвет»", desc: "Тёплый мажорный перелив" },
  { id: "gluco_deep", icon: "🪘", name: "Глюкофон «Глубина»", desc: "Низкий шаманский резонанс" },
  { id: "tibetan_bowl", icon: "🔔", name: "Тибетская чаша 528 Гц", desc: "Поющие обертоны" },
  { id: "vinyl", icon: "💿", name: "Тёплый винил", desc: "Ламповый шорох пластинки" },
  { id: "drone", icon: "✨", name: "Эфирный дрон", desc: "Глубокий тёплый эмбиент" },
];

export class AetherAudioEngine {
  constructor(audioEl, videoEl, canvasEl) {
    this.audio = audioEl;
    this.video = videoEl;
    this.canvas = canvasEl;
    this.ctx2d = canvasEl.getContext("2d");

    this.ac = null;
    this.source = null;
    this.lowFilter = null;
    this.midFilter = null;
    this.highFilter = null;
    this.panner = null;
    this.analyser = null;
    this.freqData = null;
    this.timeData = null;

    this.spatial8D = false;
    this.spatialAngle = 0;
    this.vizMode = "nebula";
    this.accent = "#e8c088";
    this.accent2 = "#b87333";
    this.currentEnergy = 0.14;

    // 14-sound ambient state
    this.ambientMaster = null;
    this.ambientMasterVal = 0.8;
    this.ambientNodes = {};
    this.ambientLevels = {};
    this.ambientTimers = {};
    for (const s of AMBIENT_SOUNDS) this.ambientLevels[s.id] = 0;

    // Particles for Nebula 3D
    this.particles = Array.from({ length: 85 }, (_, i) => ({
      angle: (i / 85) * Math.PI * 2,
      radius: 40 + Math.random() * 190,
      speed: (0.002 + Math.random() * 0.006) * (i % 2 === 0 ? 1 : -1),
      size: 1.5 + Math.random() * 2.8,
      hueShift: Math.random(),
    }));

    this.sleepTimeout = null;
    this.sleepEndAt = 0;
    this.sleepTick = null;

    this._startLoop();
  }

  setTheme(accent, accent2) {
    this.accent = accent || "#e8c088";
    this.accent2 = accent2 || "#b87333";
  }

  ensureContext() {
    if (!this.ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ac = new AC();

      // Master ambient bus (works standalone even without a song playing!)
      this.ambientMaster = this.ac.createGain();
      this.ambientMaster.gain.value = this.ambientMasterVal;
      this.ambientMaster.connect(this.ac.destination);

      // Media element DSP chain
      try {
        this.source = this.ac.createMediaElementSource(this.audio);
        this.lowFilter = this.ac.createBiquadFilter();
        this.lowFilter.type = "lowshelf";
        this.lowFilter.frequency.value = 180;

        this.midFilter = this.ac.createBiquadFilter();
        this.midFilter.type = "peaking";
        this.midFilter.frequency.value = 1100;
        this.midFilter.Q.value = 1.0;

        this.highFilter = this.ac.createBiquadFilter();
        this.highFilter.type = "highshelf";
        this.highFilter.frequency.value = 4200;

        this.panner = this.ac.createStereoPanner ? this.ac.createStereoPanner() : null;
        this.analyser = this.ac.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.84;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
        this.timeData = new Uint8Array(this.analyser.frequencyBinCount);

        this.source.connect(this.lowFilter);
        this.lowFilter.connect(this.midFilter);
        this.midFilter.connect(this.highFilter);
        if (this.panner) {
          this.highFilter.connect(this.panner);
          this.panner.connect(this.analyser);
        } else {
          this.highFilter.connect(this.analyser);
        }
        this.analyser.connect(this.ac.destination);
      } catch {
        // Fallback if media element already connected
      }
    }
    if (this.ac.state === "suspended") {
      this.ac.resume().catch(() => {});
    }
  }

  setEqPreset(name) {
    this.ensureContext();
    if (!this.lowFilter) return;
    const p = EQ_PRESETS[name] || EQ_PRESETS.studio;
    this.lowFilter.gain.value = p.low;
    this.midFilter.gain.value = p.mid;
    this.highFilter.gain.value = p.high;
  }

  set8D(enabled) {
    this.ensureContext();
    this.spatial8D = Boolean(enabled);
    if (!this.spatial8D && this.panner) this.panner.pan.value = 0;
    return this.spatial8D;
  }

  setVizMode(mode) {
    this.vizMode = mode;
    if (mode === "video" && this.video.src) this.video.classList.remove("hidden");
    else this.video.classList.add("hidden");
  }

  setAmbientMaster(percent) {
    this.ambientMasterVal = Math.max(0, Math.min(1, (Number(percent) || 0) / 100));
    if (this.ambientMaster && this.ac) {
      this.ambientMaster.gain.setTargetAtTime(this.ambientMasterVal, this.ac.currentTime, 0.06);
    }
  }

  resetAllAmbient() {
    for (const s of AMBIENT_SOUNDS) this.setAmbient(s.id, 0);
  }

  _makeNoiseBuffer(mode = "pink", seconds = 4) {
    const ac = this.ac;
    const len = ac.sampleRate * seconds;
    const buf = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, brown = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (mode === "brown") {
          brown = (brown + 0.02 * w) / 1.02;
          out[i] = brown * 2.8;
        } else if (mode === "pink") {
          b0 = 0.997 * b0 + w * 0.029;
          b1 = 0.985 * b1 + w * 0.032;
          b2 = 0.950 * b2 + w * 0.048;
          b3 = 0.850 * b3 + w * 0.07;
          out[i] = (b0 + b1 + b2 + b3 + w * 0.015) * 0.55;
        } else {
          out[i] = w * 0.45;
        }
      }
    }
    return buf;
  }

  _playGlucophoneNote(busGain, freq, decaySec = 3.2, panVal = 0) {
    const ac = this.ac;
    const now = ac.currentTime;
    const osc1 = ac.createOscillator();
    const osc2 = ac.createOscillator();
    const g = ac.createGain();
    const filt = ac.createBiquadFilter();

    // Warm metallic-woody tongue drum harmonic (fundamental + soft 2.75x overtone)
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 2.0, now);

    const overtoneGain = ac.createGain();
    overtoneGain.gain.setValueAtTime(0.16, now);
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, now + decaySec * 0.45);

    filt.type = "lowpass";
    filt.frequency.setValueAtTime(freq * 4.5, now);
    filt.frequency.exponentialRampToValueAtTime(freq * 1.4, now + decaySec);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0005, now + decaySec);

    osc1.connect(filt);
    osc2.connect(overtoneGain).connect(filt);
    filt.connect(g);

    if (ac.createStereoPanner) {
      const p = ac.createStereoPanner();
      p.pan.value = panVal;
      g.connect(p).connect(busGain);
    } else {
      g.connect(busGain);
    }

    osc1.start(now); osc2.start(now);
    osc1.stop(now + decaySec + 0.1);
    osc2.stop(now + decaySec + 0.1);
  }

  _ensureAmbientLayer(id) {
    if (this.ambientNodes[id]) return this.ambientNodes[id];
    this.ensureContext();
    const ac = this.ac;
    const bus = ac.createGain();
    bus.gain.value = 0;
    bus.connect(this.ambientMaster);

    const loopNoise = (mode, filterSetup) => {
      const src = ac.createBufferSource();
      src.buffer = this._makeNoiseBuffer(mode, 4);
      src.loop = true;
      let node = src;
      for (const f of filterSetup) {
        const bq = ac.createBiquadFilter();
        bq.type = f.type;
        bq.frequency.value = f.freq;
        if (f.Q) bq.Q.value = f.Q;
        node.connect(bq);
        node = bq;
      }
      node.connect(bus);
      src.start();
      return node;
    };

    if (id === "rain_light") {
      loopNoise("pink", [{ type: "bandpass", freq: 1150, Q: 0.55 }, { type: "lowpass", freq: 3400 }]);
    } else if (id === "rain_storm") {
      loopNoise("pink", [{ type: "bandpass", freq: 850, Q: 0.45 }, { type: "lowpass", freq: 2600 }]);
      // Soft distant thunder rumbles
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        if (Math.random() > 0.35) return;
        const now = ac.currentTime;
        const src = ac.createBufferSource();
        src.buffer = this._makeNoiseBuffer("brown", 4);
        const lp = ac.createBiquadFilter();
        lp.type = "lowpass"; lp.frequency.setValueAtTime(125, now);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.55, now + 0.7);
        g.gain.exponentialRampToValueAtTime(0.001, now + 3.8);
        src.connect(lp).connect(g).connect(bus);
        src.start(now); src.stop(now + 4.0);
      }, 4200);
    } else if (id === "sea") {
      const lp = loopNoise("brown", [{ type: "lowpass", freq: 340 }]);
      const lfo = ac.createOscillator();
      const lfoG = ac.createGain();
      lfo.frequency.value = 0.11;
      lfoG.gain.value = 210;
      lfo.connect(lfoG).connect(lp.frequency);
      lfo.start();
    } else if (id === "river") {
      loopNoise("brown", [{ type: "bandpass", freq: 420, Q: 0.4 }, { type: "lowpass", freq: 1400 }]);
    } else if (id === "brook") {
      const bp = loopNoise("pink", [{ type: "bandpass", freq: 1650, Q: 1.4 }]);
      const lfo = ac.createOscillator();
      const lfoG = ac.createGain();
      lfo.frequency.value = 2.4;
      lfoG.gain.value = 450;
      lfo.connect(lfoG).connect(bp.frequency);
      lfo.start();
      // Gentle water droplets
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        const now = ac.currentTime;
        const osc = ac.createOscillator();
        const g = ac.createGain();
        const f = 900 + Math.random() * 1400;
        osc.type = "sine";
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 1.45, now + 0.09);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.08, now + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 0.12);
        osc.connect(g).connect(bus);
        osc.start(now); osc.stop(now + 0.14);
      }, 480);
    } else if (id === "birds") {
      // Soft forest air + organic morning bird trills
      loopNoise("pink", [{ type: "lowpass", freq: 520 }]);
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        if (Math.random() > 0.65) return;
        const notes = 2 + Math.floor(Math.random() * 3);
        const base = 2100 + Math.random() * 1400;
        const panVal = (Math.random() - 0.5) * 1.3;
        for (let i = 0; i < notes; i++) {
          const t0 = ac.currentTime + i * (0.11 + Math.random() * 0.06);
          const osc = ac.createOscillator();
          const g = ac.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(base, t0);
          osc.frequency.exponentialRampToValueAtTime(base * (1.15 + Math.random() * 0.25), t0 + 0.06);
          osc.frequency.exponentialRampToValueAtTime(base * 0.92, t0 + 0.12);
          g.gain.setValueAtTime(0.0005, t0);
          g.gain.linearRampToValueAtTime(0.11, t0 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.14);
          if (ac.createStereoPanner) {
            const p = ac.createStereoPanner(); p.pan.value = panVal;
            osc.connect(g).connect(p).connect(bus);
          } else {
            osc.connect(g).connect(bus);
          }
          osc.start(t0); osc.stop(t0 + 0.16);
        }
      }, 1500);
    } else if (id === "night_forest") {
      // Warm evening breeze + gentle rhythmic crickets
      const lp = loopNoise("brown", [{ type: "lowpass", freq: 290 }]);
      const lfo = ac.createOscillator();
      const lfoG = ac.createGain();
      lfo.frequency.value = 0.09; lfoG.gain.value = 110;
      lfo.connect(lfoG).connect(lp.frequency); lfo.start();
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        const now = ac.currentTime;
        const osc = ac.createOscillator();
        const g = ac.createGain();
        osc.type = "sine";
        osc.frequency.value = 3850 + Math.random() * 240;
        for (let k = 0; k < 3; k++) {
          const tk = now + k * 0.065;
          g.gain.setValueAtTime(0.0005, tk);
          g.gain.linearRampToValueAtTime(0.04, tk + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0005, tk + 0.05);
        }
        osc.connect(g).connect(bus);
        osc.start(now); osc.stop(now + 0.24);
      }, 1150);
    } else if (id === "fireplace") {
      loopNoise("brown", [{ type: "lowpass", freq: 190 }]);
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        if (Math.random() > 0.55) return;
        const now = ac.currentTime;
        const src = ac.createBufferSource();
        src.buffer = this._makeNoiseBuffer("white", 0.08);
        const bp = ac.createBiquadFilter();
        bp.type = "bandpass"; bp.frequency.value = 1600 + Math.random() * 2200; bp.Q.value = 2.5;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.18 + Math.random() * 0.16, now + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);
        src.connect(bp).connect(g).connect(bus);
        src.start(now); src.stop(now + 0.06);
      }, 220);
    } else if (id === "gluco_space") {
      // 432Hz Minor Pentatonic Hang / Glucophone
      const scale = [216.0, 256.87, 288.33, 324.0, 384.87, 432.0, 513.74];
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        const freq = scale[Math.floor(Math.random() * scale.length)];
        this._playGlucophoneNote(bus, freq, 3.6, (Math.random() - 0.5) * 0.9);
      }, 1750);
    } else if (id === "gluco_dawn") {
      // Warm Major Pentatonic Glucophone
      const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33];
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        const freq = scale[Math.floor(Math.random() * scale.length)];
        this._playGlucophoneNote(bus, freq, 3.0, (Math.random() - 0.5) * 1.1);
      }, 1450);
    } else if (id === "gluco_deep") {
      // Deep Shamanic Low Glucophone
      const scale = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66];
      this.ambientTimers[id] = setInterval(() => {
        if ((this.ambientLevels[id] || 0) <= 0 || ac.state !== "running") return;
        const freq = scale[Math.floor(Math.random() * scale.length)];
        this._playGlucophoneNote(bus, freq, 4.5, (Math.random() - 0.5) * 0.7);
      }, 2350);
    } else if (id === "tibetan_bowl") {
      // Singing Bowl 528Hz with slow harmonic beating
      const freqs = [264.0, 528.0, 530.2, 792.0];
      freqs.forEach((f, idx) => {
        const osc = ac.createOscillator();
        osc.type = "sine"; osc.frequency.value = f;
        const g = ac.createGain();
        g.gain.value = idx === 0 ? 0.12 : idx < 3 ? 0.08 : 0.03;
        osc.connect(g).connect(bus);
        osc.start();
      });
    } else if (id === "vinyl") {
      loopNoise("white", [{ type: "highpass", freq: 3800 }, { type: "lowpass", freq: 7200 }]);
      const hum = ac.createOscillator();
      const humG = ac.createGain();
      hum.type = "sine"; hum.frequency.value = 100; humG.gain.value = 0.04;
      hum.connect(humG).connect(bus); hum.start();
    } else if (id === "drone") {
      // Warm 136.1Hz Om / Space Drone
      const osc1 = ac.createOscillator();
      const osc2 = ac.createOscillator();
      osc1.type = "sine"; osc1.frequency.value = 136.1;
      osc2.type = "triangle"; osc2.frequency.value = 204.15;
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = 320;
      osc1.connect(lp); osc2.connect(lp);
      lp.connect(bus);
      osc1.start(); osc2.start();
    }

    this.ambientNodes[id] = bus;
    return bus;
  }

  setAmbient(id, percent) {
    const v = Math.max(0, Math.min(100, Number(percent) || 0));
    this.ambientLevels[id] = v;
    if (v === 0 && !this.ambientNodes[id]) return;
    const bus = this._ensureAmbientLayer(id);
    const scaleMap = {
      vinyl: 0.09,
      drone: 0.16,
      tibetan_bowl: 0.22,
      birds: 0.45,
      night_forest: 0.35,
      gluco_space: 0.55,
      gluco_dawn: 0.5,
      gluco_deep: 0.6,
    };
    const scale = scaleMap[id] ?? 0.32;
    bus.gain.setTargetAtTime((v / 100) * scale, this.ac.currentTime, 0.08);
  }

  setSleepTimer(minutes, onTick, onExpire) {
    clearTimeout(this.sleepTimeout);
    clearInterval(this.sleepTick);
    const m = Number(minutes) || 0;
    if (m <= 0) {
      this.sleepEndAt = 0;
      if (onTick) onTick("");
      return;
    }
    this.sleepEndAt = Date.now() + m * 60 * 1000;
    const update = () => {
      const left = Math.max(0, this.sleepEndAt - Date.now());
      const mm = Math.floor(left / 60000);
      const ss = Math.floor((left % 60000) / 1000);
      if (onTick) onTick(`⏳ ${mm}:${String(ss).padStart(2, "0")}`);
    };
    update();
    this.sleepTick = setInterval(update, 1000);
    this.sleepTimeout = setTimeout(() => {
      clearInterval(this.sleepTick);
      this.audio.pause();
      if (!this.video.paused) this.video.pause();
      this.resetAllAmbient();
      if (onTick) onTick("");
      if (onExpire) onExpire();
    }, m * 60 * 1000);
  }

  _startLoop() {
    const render = () => {
      requestAnimationFrame(render);

      // 8D Orbiting Pan
      if (this.spatial8D && this.panner && !this.audio.paused) {
        this.spatialAngle += 0.017;
        this.panner.pan.value = Math.sin(this.spatialAngle) * 0.86;
      }

      let bass = 0.14;
      if (this.analyser && !this.audio.paused) {
        this.analyser.getByteFrequencyData(this.freqData);
        this.analyser.getByteTimeDomainData(this.timeData);
        let sum = 0;
        for (let i = 0; i < 14; i++) sum += this.freqData[i];
        bass = sum / (14 * 255);
      } else {
        bass = 0.12 + 0.06 * Math.sin(performance.now() * 0.002);
      }
      this.currentEnergy = bass;

      // Only draw visualizer when stage is visible
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10 || this.vizMode === "video") return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.floor(rect.width * dpr);
      const h = Math.floor(rect.height * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }

      const ctx = this.ctx2d;
      ctx.fillStyle = "rgba(17, 11, 7, 0.26)";
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;

      if (this.vizMode === "nebula") {
        const coreR = Math.min(w, h) * (0.12 + bass * 0.14);
        const grad = ctx.createRadialGradient(cx, cy, coreR * 0.1, cx, cy, coreR * 2.2);
        grad.addColorStop(0, "#fff2d6");
        grad.addColorStop(0.35, this.accent);
        grad.addColorStop(0.7, this.accent2 + "77");
        grad.addColorStop(1, "transparent");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = this.accent;
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        const bars = 64;
        for (let i = 0; i <= bars; i++) {
          const ang = (i / bars) * Math.PI * 2;
          const v = this.freqData ? (this.freqData[i % this.freqData.length] / 255) : (0.1 + 0.08 * Math.sin(ang * 4 + performance.now() * 0.003));
          const r = coreR * 1.15 + v * Math.min(w, h) * 0.18;
          const x = cx + Math.cos(ang) * r;
          const y = cy + Math.sin(ang) * r;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();

        for (const p of this.particles) {
          p.angle += p.speed * (1 + bass * 2.4);
          const rr = (p.radius / 260) * Math.min(w, h) * (0.45 + bass * 0.18);
          const px = cx + Math.cos(p.angle) * rr * 1.35;
          const py = cy + Math.sin(p.angle) * rr * 0.72;
          ctx.fillStyle = p.hueShift > 0.5 ? this.accent : this.accent2;
          ctx.beginPath();
          ctx.arc(px, py, p.size * dpr * (0.8 + bass), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (this.vizMode === "spectrum") {
        const count = 64;
        const barW = (w * 0.86) / count;
        const startX = w * 0.07;
        for (let i = 0; i < count; i++) {
          const v = this.freqData
            ? this.freqData[i] / 255
            : 0.08 + 0.06 * Math.abs(Math.sin(i * 0.25 + performance.now() * 0.003));
          const bh = Math.max(4 * dpr, v * h * 0.7);
          const grad = ctx.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
          grad.addColorStop(0, this.accent);
          grad.addColorStop(0.5, "#fff4dc");
          grad.addColorStop(1, this.accent2);
          ctx.fillStyle = grad;
          ctx.fillRect(startX + i * barW + 2, cy - bh / 2, Math.max(2, barW - 4), bh);
        }
      } else if (this.vizMode === "wave") {
        for (let layer = 0; layer < 3; layer++) {
          ctx.beginPath();
          ctx.strokeStyle = layer === 0 ? this.accent : layer === 1 ? this.accent2 : "#fff2d688";
          ctx.lineWidth = (3 - layer * 0.7) * dpr;
          const len = this.timeData ? this.timeData.length : 128;
          for (let i = 0; i < len; i++) {
            const x = (i / (len - 1)) * w;
            const sample = this.timeData
              ? (this.timeData[i] - 128) / 128
              : Math.sin(i * 0.12 + performance.now() * 0.004 + layer) * 0.15;
            const y = cy + sample * h * (0.28 + layer * 0.08) + Math.sin(i * 0.05 + performance.now() * 0.002 + layer) * 14 * dpr;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
    };
    render();
  }
}
