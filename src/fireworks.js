// A fireworks show as plain numbers: rockets fly up and burst into sparks that fall and fade.
// app.js draws `sparks` on a canvas. Positions are in screen heights: y from 0 (top) to 1
// (bottom), x from 0 to `aspect` (width / height), so bursts come out round.
const GRAVITY = 0.55; // screen heights per second squared
const ROCKET_GRAVITY = 2; // rockets are heavy, so they climb fast and burst within a second
const DRAG = 1.6; // how fast sparks slow down, per second

export class Fireworks {
  constructor({ colors, aspect = 1.6, durationMs = 7000, random = Math.random }) {
    this.colors = colors;
    this.aspect = aspect;
    this.durationMs = durationMs;
    this.random = random;
    this.elapsed = 0;
    this.nextRocket = 0;
    this.rockets = [];
    this.sparks = []; // { x, y, vx, vy, age, life, color }
  }

  get over() {
    return this.elapsed >= this.durationMs && this.rockets.length === 0 && this.sparks.length === 0;
  }

  // Advance the show by dtMs. Returns false once it is over.
  step(dtMs) {
    const dt = Math.min(dtMs, 100) / 1000;
    this.elapsed += dtMs;
    const between = (low, high) => low + this.random() * (high - low);

    if (this.elapsed < this.durationMs && this.elapsed >= this.nextRocket) {
      this.nextRocket = this.elapsed + between(150, 400);
      this.rockets.push({
        x: between(0.15, 0.85) * this.aspect,
        y: 1,
        vx: between(-0.05, 0.05),
        vy: -between(1.4, 1.9),
        color: this.colors[Math.floor(this.random() * this.colors.length) % this.colors.length],
      });
    }

    for (const rocket of this.rockets) {
      rocket.vy += ROCKET_GRAVITY * dt;
      rocket.x += rocket.vx * dt;
      rocket.y += rocket.vy * dt;
      this.sparks.push({ x: rocket.x, y: rocket.y, vx: 0, vy: 0, age: 0, life: 0.25, color: '#ffffff' });
      if (rocket.vy > -0.15) {
        rocket.burst = true;
        const count = Math.round(between(50, 80));
        for (let i = 0; i < count; i++) {
          const angle = between(0, Math.PI * 2);
          const speed = between(0.05, 0.4);
          this.sparks.push({
            x: rocket.x,
            y: rocket.y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            age: 0,
            life: between(0.9, 1.6),
            color: rocket.color,
          });
        }
      }
    }
    this.rockets = this.rockets.filter((rocket) => !rocket.burst);

    for (const spark of this.sparks) {
      const slow = Math.exp(-DRAG * dt);
      spark.vx *= slow;
      spark.vy = spark.vy * slow + GRAVITY * 0.35 * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.age += dt;
    }
    this.sparks = this.sparks.filter((spark) => spark.age < spark.life);
    return !this.over;
  }
}
