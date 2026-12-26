/** Damped spring for anything with mass: overshoots a little, settles, never snaps. Stable at any frame rate. */
export class Spring {
  value = 0;
  velocity = 0;
  constructor(
    /** natural frequency, rad/s */
    private readonly omega: number,
    /** 1 = no overshoot */
    private readonly damping: number,
  ) {}

  step(target: number, dt: number) {
    // Semi-implicit Euler needs small steps to stay stable when a phone drops to 10 fps.
    const n = Math.max(1, Math.ceil(dt / 0.012));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.velocity += (this.omega * this.omega * (target - this.value) - 2 * this.damping * this.omega * this.velocity) * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }

  kick(v: number) {
    this.velocity += v;
  }
}
