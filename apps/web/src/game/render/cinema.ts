/** The film crew: cuts between a camera on the kerb, a low tracking car, a wheel mount, a crane and a helicopter. */
export interface Subject {
  x: number;
  z: number;
  heading: number;
  speed: number;
}
export interface Shot {
  x: number;
  y: number;
  z: number;
  /** what it looks at */
  tx: number;
  ty: number;
  tz: number;
  fov: number;
}
export const SHOTS = ['kerb', 'track', 'wheel', 'crane', 'air'] as const;
export type ShotKind = (typeof SHOTS)[number];

const LENGTH: Record<ShotKind, number> = { kerb: 9, track: 6, wheel: 4.5, crane: 6, air: 7 };

export class FilmCrew {
  kind: ShotKind = 'kerb';
  private age = Infinity;
  private at = { x: 0, z: 0 };
  private side = 1;
  private n = -1;
  private fov = 0.6;
  private blind = false;
  private hidden = 0;

  /** Whether something stands between the lens and the car. */
  see(blind: boolean) {
    this.blind = blind;
  }

  /** `verge` is the distance from the car to the roadside on its left (−) or right (+) side, so that nobody films from a lane. */
  update(s: Subject, dt: number, verge: (side: 1 | -1, ahead: number) => { x: number; z: number }): Shot {
    this.age += dt;
    // A bus driving through the shot is fine; one that stays there is a reason to cut.
    this.hidden = this.blind ? this.hidden + dt : 0;
    const away = Math.hypot(s.x - this.at.x, s.z - this.at.z);
    const gone = this.kind === 'kerb' && this.age > 1 && away > 70;
    if (this.age > LENGTH[this.kind] || gone || this.hidden > 0.7) this.cut(s, verge);
    const f = { x: Math.sin(s.heading), z: Math.cos(s.heading) };
    const r = { x: f.z, z: -f.x };
    const k = this.side;
    const put = (ahead: number, right: number, y: number, ta: number, ty: number, fov: number): Shot => ({
      x: s.x + f.x * ahead + r.x * right,
      y,
      z: s.z + f.z * ahead + r.z * right,
      tx: s.x + f.x * ta,
      ty,
      tz: s.z + f.z * ta,
      fov,
    });
    switch (this.kind) {
      case 'kerb': {
        // The operator zooms to keep the car the same size in the frame.
        const want = Math.max(0.1, Math.min(0.75, 2 * Math.atan(4.2 / Math.max(6, Math.hypot(s.x - this.at.x, s.z - this.at.z)))));
        this.fov += (want - this.fov) * (1 - Math.exp(-dt * 5));
        return { x: this.at.x, y: 1.5, z: this.at.z, tx: s.x, ty: 0.75, tz: s.z, fov: this.fov };
      }
      case 'track':
        return put(5.4 - this.age * 0.5, k * 2.3, 0.62, 0, 0.72, 0.8);
      case 'wheel':
        return put(-2.3, k * 1.45, 0.62, 3.4, 0.5, 0.95);
      case 'crane':
        return put(-6.5 - this.age * 0.5, k * 1.6, 2.2 + this.age * 1.1, 4, 0.5, 0.75);
      case 'air':
        return put(-22 + this.age * 1.6, k * 5, 24, 5, 0, 0.6);
    }
  }

  private cut(s: Subject, verge: (side: 1 | -1, ahead: number) => { x: number; z: number }) {
    this.n++;
    this.kind = SHOTS[this.n % SHOTS.length]!;
    // Waiting at the kerb for a parked car would be a dull shot from far away.
    this.side = this.n % 2 ? 1 : -1;
    this.age = 0;
    this.hidden = 0;
    this.blind = false;
    if (this.kind === 'kerb') {
      this.at = verge(this.side as 1 | -1, Math.min(45, 9 + s.speed * 2));
      this.fov = 0.3;
    }
  }
}
