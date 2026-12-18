// 2098 Pro DSP Audio Engine + 4-Mode Canvas Visualizer + Real-Time Ambient Synth Mixer

const EQ_PRESETS = {
  studio: { low: 0, mid: 0, high: 0 },
  bass: { low: 7.5, mid: -1.5, high: 2.5 },
  enigma: { low: 3.5, mid: 1.5, high: 5.5 },
  chill: { low: 2.5, mid: -2.0, high: -3.5 },
};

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
    this.accent = "#00f0ff";
    this.accent2 = "#8b5cf6";

    // Ambient synthesizer nodes
    this.ambientGains = {};
    this.ambientReady = false;

    // Particles for Nebula 3D
    this.particles = Array.from({ length: 85 }, (_, i) => ({
      angle: (i / 85) * Math.PI * 2,
      radius: 40 + Math.random() * 190,
      speed: (0.002 + Math.random() * 0.007) * (i % 2 === 0 ? 1 : -1),
      size: 1.5 + Math.random() * 2.8,
      hueShift: Math.random(),
    }));

    this.sleepTimeout = null;
    this.sleepEndAt = 0;
    this.sleepTick = null;

    this._raf = null;
    this._startLoop();
  }

  setTheme(accent, accent2) {
    this.accent = accent || "#00f0ff";
    this.accent2 = accent2 || "#8b5cf6";
  }

  ensureContext() {
    if (!this.ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ac = new AC();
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
      this.analyser.smoothingTimeConstant = 0.82;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeData = new Uint8Array(this.analyser.frequencyBinCount);

      let chain = this.source;
      chain.connect(this.lowFilter);
      this.lowFilter.connect(this.midFilter);
      this.midFilter.connect(this.highFilter);
      if (this.panner) {
        this.highFilter.connect(this.panner);
        this.panner.connect(this.analyser);
      } else {
        this.highFilter.connect(this.analyser);
      }
      this.analyser.connect(this.ac.destination);
    }
    if (this.ac.state === "suspended") {
      this.ac.resume().catch(() => {});
    }
  }

  setEqPreset(name) {
    this.ensureContext();
    const p = EQ_PRESETS[name] || EQ_PRESETS.studio;
    this.lowFilter.gain.value = p.low;
    this.midFilter.gain.value = p.mid;
    this.highFilter.gain.value = p.high;
  }

  set8D(enabled) {
    this.ensureContext();
    this.spatial8D = Boolean(enabled);
    if (!this.spatial8D && this.panner) {
      this.panner.pan.value = 0;
    }
    return this.spatial8D;
  }

  setVizMode(mode) {
    this.vizMode = mode;
    if (mode === "video" && this.video.src) {
      this.video.classList.remove("hidden");
    } else {
      this.video.classList.add("hidden");
    }
  }

  _initAmbient() {
    if (this.ambientReady) return;
    this.ensureContext();
    const ac = this.ac;

    // Noise buffer helper (3 seconds stereo)
    const makeNoise = (pink = false) => {
      const len = ac.sampleRate * 3;
      const buf = ac.createBuffer(2, len, ac.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const out = buf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (pink) {
            b0 = 0.997 * b0 + w * 0.029;
            b1 = 0.985 * b1 + w * 0.032;
            b2 = 0.950 * b2 + w * 0.048;
            out[i] = (b0 + b1 + b2 + w * 0.02) * 0.6;
          } else {
            out[i] = w * 0.5;
          }
        }
      }
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.start();
      return src;
    };

    // 1. Rain (bandpass pink noise)
    const rainSrc = makeNoise(true);
    const rainFilt = ac.createBiquadFilter();
    rainFilt.type = "bandpass";
    rainFilt.frequency.value = 1400;
    rainFilt.Q.value = 0.7;
    const rainGain = ac.createGain();
    rainGain.gain.value = 0;
    rainSrc.connect(rainFilt).connect(rainGain).connect(ac.destination);
    this.ambientGains.rain = rainGain;

    // 2. Space Drone (136.1Hz + 204.15Hz soft harmonic sine)
    const osc1 = ac.createOscillator();
    const osc2 = ac.createOscillator();
    osc1.type = "sine"; osc1.frequency.value = 136.1;
    osc2.type = "triangle"; osc2.frequency.value = 204.15;
    const spaceFilt = ac.createBiquadFilter();
    spaceFilt.type = "lowpass"; spaceFilt.frequency.value = 340;
    const spaceGain = ac.createGain();
    spaceGain.gain.value = 0;
    osc1.connect(spaceFilt); osc2.connect(spaceFilt);
    spaceFilt.connect(spaceGain).connect(ac.destination);
    osc1.start(); osc2.start();
    this.ambientGains.space = spaceGain;

    // 3. Ocean (LFO-modulated lowpass noise)
    const oceanSrc = makeNoise(true);
    const oceanFilt = ac.createBiquadFilter();
    oceanFilt.type = "lowpass"; oceanFilt.frequency.value = 380;
    const oceanLfo = ac.createOscillator();
    const oceanLfoGain = ac.createGain();
    oceanLfo.frequency.value = 0.12;
    oceanLfoGain.gain.value = 220;
    oceanLfo.connect(oceanLfoGain).connect(oceanFilt.frequency);
    oceanLfo.start();
    const oceanGain = ac.createGain();
    oceanGain.gain.value = 0;
    oceanSrc.connect(oceanFilt).connect(oceanGain).connect(ac.destination);
    this.ambientGains.ocean = oceanGain;

    // 4. Vinyl (highpass crackle)
    const vinylSrc = makeNoise(false);
    const vinylFilt = ac.createBiquadFilter();
    vinylFilt.type = "highpass"; vinylFilt.frequency.value = 3600;
    const vinylGain = ac.createGain();
    vinylGain.gain.value = 0;
    vinylSrc.connect(vinylFilt).connect(vinylGain).connect(ac.destination);
    this.ambientGains.vinyl = vinylGain;

    this.ambientReady = true;
  }

  setAmbient(kind, percent) {
    const v = Math.max(0, Math.min(100, Number(percent) || 0));
    if (v > 0 && !this.ambientReady) this._initAmbient();
    if (!this.ambientReady) return;
    this.ensureContext();
    const node = this.ambientGains[kind];
    if (!node) return;
    const scale = kind === "vinyl" ? 0.06 : kind === "space" ? 0.14 : 0.25;
    node.gain.setTargetAtTime((v / 100) * scale, this.ac.currentTime, 0.08);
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
      if (onTick) onTick("");
      if (onExpire) onExpire();
    }, m * 60 * 1000);
  }

  _startLoop() {
    const render = () => {
      this._raf = requestAnimationFrame(render);

      // 8D Orbiting Pan
      if (this.spatial8D && this.panner && !this.audio.paused) {
        this.spatialAngle += 0.018;
        this.panner.pan.value = Math.sin(this.spatialAngle) * 0.88;
      }

      // Only draw when stage is visible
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
      ctx.fillStyle = "rgba(3, 6, 15, 0.24)";
      ctx.fillRect(0, 0, w, h);

      let bass = 0.15;
      if (this.analyser && !this.audio.paused) {
        this.analyser.getByteFrequencyData(this.freqData);
        this.analyser.getByteTimeDomainData(this.timeData);
        let sum = 0;
        for (let i = 0; i < 14; i++) sum += this.freqData[i];
        bass = sum / (14 * 255);
      } else {
        // Gentle idle breathing
        bass = 0.12 + 0.06 * Math.sin(performance.now() * 0.002);
      }

      const cx = w / 2;
      const cy = h / 2;

      if (this.vizMode === "nebula") {
        // Glowing quantum core
        const coreR = Math.min(w, h) * (0.12 + bass * 0.14);
        const grad = ctx.createRadialGradient(cx, cy, coreR * 0.1, cx, cy, coreR * 2.2);
        grad.addColorStop(0, this.accent);
        grad.addColorStop(0.45, this.accent2 + "88");
        grad.addColorStop(1, "transparent");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 2.2, 0, Math.PI * 2);
        ctx.fill();

        // Orbiting frequency ring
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

        // Particles
        for (const p of this.particles) {
          p.angle += p.speed * (1 + bass * 2.6);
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
          grad.addColorStop(0.5, "#ffffff");
          grad.addColorStop(1, this.accent2);
          ctx.fillStyle = grad;
          ctx.fillRect(startX + i * barW + 2, cy - bh / 2, Math.max(2, barW - 4), bh);
        }
      } else if (this.vizMode === "wave") {
        for (let layer = 0; layer < 3; layer++) {
          ctx.beginPath();
          ctx.strokeStyle = layer === 0 ? this.accent : layer === 1 ? this.accent2 : "#ffffff88";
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
