/** The last few seconds of everything on screen, kept so that they can be filmed again. Poses only: nothing here touches the race. */
import type { CarPose } from './vehicles';
import type { TrafficItem } from './traffic';

export type Rival = CarPose & { id: string | number; colorKey: string };
export interface Frame {
  t: number;
  me: CarPose;
  others: Rival[];
  traffic: TrafficItem[];
}

const EVERY = 0.1;
/** metres around the car worth remembering */
const REACH = 220;
export const REPLAY_SECONDS = 12;

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const turn = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
/** Between two poses; a reset or a respawn (over 20 m in a tenth of a second) is a cut, not a slide. */
const between = <T extends { x: number; z: number; heading: number }>(a: T, b: T | undefined, k: number): T =>
  !b || Math.hypot(b.x - a.x, b.z - a.z) > 20 ? a : { ...a, x: mix(a.x, b.x, k), z: mix(a.z, b.z, k), heading: turn(a.heading, b.heading, k) };

export class Replay {
  private readonly frames: Frame[] = [];

  record(t: number, me: CarPose, others: Rival[], traffic: TrafficItem[]) {
    const last = this.frames.at(-1);
    if (last && t - last.t < EVERY) return;
    const near = (o: { x: number; z: number }) => Math.abs(o.x - me.x) < REACH && Math.abs(o.z - me.z) < REACH;
    this.frames.push({ t, me: { ...me }, others: others.filter(near).map((o) => ({ ...o })), traffic: traffic.filter(near).map((o) => ({ ...o })) });
    while (this.frames.length && t - this.frames[0]!.t > REPLAY_SECONDS) this.frames.shift();
  }

  get seconds() {
    return this.frames.length > 1 ? this.frames.at(-1)!.t - this.frames[0]!.t : 0;
  }

  /** `at` seconds from the start of the recording; null once it has run out. */
  sample(at: number): Omit<Frame, 't'> | null {
    if (at < 0 || at >= this.seconds) return null;
    const t = this.frames[0]!.t + at;
    let i = this.frames.findIndex((f) => f.t > t) - 1;
    if (i < 0) i = 0;
    const a = this.frames[i]!;
    const b = this.frames[i + 1]!;
    const k = (t - a.t) / (b.t - a.t);
    const others = new Map(b.others.map((o) => [o.id, o]));
    const traffic = new Map(b.traffic.map((o) => [o.id, o]));
    return {
      me: between(a.me, b.me, k),
      others: a.others.map((o) => between(o, others.get(o.id), k)),
      traffic: a.traffic.map((o) => between(o, traffic.get(o.id), k)),
    };
  }
}
