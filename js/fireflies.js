// Living Fireflies & Golden Embers Canvas (inspired by -fedot-skazka warm golden atmosphere)

export class FirefliesCanvas {
  constructor(canvasEl, getEnergyFn) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.getEnergy = getEnergyFn || (() => 0.15);
    this.w = 0;
    this.h = 0;
    this.fireflies = [];
    this.stars = [];
    this._resize();
    window.addEventListener("resize", () => this._resize());
    this._loop();
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.h = this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.dpr = dpr;

    const ffCount = window.innerWidth < 680 ? 24 : 42;
    this.fireflies = Array.from({ length: ffCount }, () => ({
      x: Math.random() * this.w,
      y: Math.random() * this.h,
      vx: (Math.random() - 0.5) * 0.45 * dpr,
      vy: (-0.15 - Math.random() * 0.35) * dpr,
      phase: Math.random() * Math.PI * 2,
      pulseSpeed: 0.014 + Math.random() * 0.025,
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: 0.008 + Math.random() * 0.016,
      r: (1.6 + Math.random() * 2.4) * dpr,
      warmth: Math.random(), // 0 = champagne gold, 1 = deep honey amber
    }));

    const starCount = window.innerWidth < 680 ? 55 : 110;
    this.stars = Array.from({ length: starCount }, () => ({
      x: Math.random() * this.w,
      y: Math.random() * this.h,
      r: (0.5 + Math.random() * 1.1) * dpr,
      o: Math.random(),
      s: (Math.random() - 0.5) * 0.016,
    }));
  }

  _loop() {
    const draw = () => {
      requestAnimationFrame(draw);
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.w, this.h);

      const energy = Math.min(1, Math.max(0, this.getEnergy()));

      // Soft twinkling golden dust stars
      for (const s of this.stars) {
        s.o += s.s;
        if (s.o > 0.65) s.s = -Math.abs(s.s);
        if (s.o < 0.05) s.s = Math.abs(s.s);
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(245, 219, 176, ${s.o.toFixed(2)})`;
        ctx.fill();
      }

      // Living floating fireflies with curving flight and warm pulsing halos
      for (const f of this.fireflies) {
        f.phase += f.pulseSpeed * (1 + energy * 1.2);
        f.swayPhase += f.swaySpeed;

        f.x += f.vx + Math.sin(f.swayPhase) * 0.35 * this.dpr;
        f.y += f.vy + Math.cos(f.swayPhase * 0.8) * 0.22 * this.dpr;

        if (f.x < -30) f.x = this.w + 30;
        if (f.x > this.w + 30) f.x = -30;
        if (f.y < -30) { f.y = this.h + 30; f.x = Math.random() * this.w; }
        if (f.y > this.h + 30) f.y = -30;

        const glow = (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(f.phase))) * (0.85 + energy * 0.55);
        const haloR = f.r * (4.2 + energy * 2.5);
        const col = f.warmth > 0.5 ? "232, 176, 94" : "248, 224, 162";

        const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, haloR);
        grad.addColorStop(0, `rgba(255, 246, 214, ${Math.min(1, glow * 0.95).toFixed(2)})`);
        grad.addColorStop(0.32, `rgba(${col}, ${(glow * 0.55).toFixed(2)})`);
        grad.addColorStop(1, "rgba(214, 155, 84, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, haloR, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    draw();
  }
}
