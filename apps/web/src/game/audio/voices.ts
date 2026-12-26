/** What each car and each kind of traffic sounds like, and who is close enough to be heard. Numbers only: see DriveAudio. */
import type { TrafficType, VehicleCode } from '@redline/shared';

export interface EngineVoice {
  /** Strength of each multiple of half the crank speed (index 0 unused). A V8 fires 4 times a turn: index 8. */
  orders: number[];
  /** exhaust drive (roughness), and how far the tone opens up under load */
  grit: number;
  bright: number;
  level: number;
  /** turbo whistle, supercharger whine, and pops from the exhaust on a closed throttle: 0–1 */
  turbo: number;
  whine: number;
  crackle: number;
  /** uneven idle, rpm */
  lope: number;
}

const orders = (o: Record<number, number>) => Array.from({ length: 33 }, (_, i) => o[i] ?? (i ? 0.03 : 0));

/** By the character each car has in the physics (`VEHICLES`): sound follows it, and gives no advantage. */
export const ENGINE_VOICES: Record<VehicleCode, EngineVoice> = {
  // naturally aspirated V6: smooth, rising to a howl
  vortex_gt: { orders: orders({ 1: 0.16, 2: 0.2, 3: 0.12, 4: 0.3, 5: 0.1, 6: 1, 7: 0.12, 8: 0.2, 9: 0.36, 12: 0.5, 15: 0.16, 18: 0.2, 24: 0.07 }), grit: 2.2, bright: 1, level: 1, turbo: 0, whine: 0, crackle: 0.45, lope: 14 },
  // supercharged cross-plane V8: uneven pulses give the burble, the blower whines on top
  thunder_rs: { orders: orders({ 1: 0.34, 2: 0.16, 3: 0.5, 4: 0.42, 5: 0.44, 6: 0.2, 7: 0.3, 8: 1, 9: 0.18, 11: 0.2, 13: 0.16, 16: 0.42, 24: 0.12 }), grit: 3, bright: 0.74, level: 1.12, turbo: 0, whine: 0.7, crackle: 0.8, lope: 46 },
  // mid-mounted V10: thin at idle, a scream near the red line
  phantom_x: { orders: orders({ 1: 0.06, 2: 0.08, 5: 0.34, 10: 1, 15: 0.3, 20: 0.62, 25: 0.16, 30: 0.3 }), grit: 1.7, bright: 1.4, level: 0.86, turbo: 0, whine: 0, crackle: 0.6, lope: 9 },
  // twin-turbo V6 tuned for low revs: deep, muffled, whistling
  titan_xr: { orders: orders({ 1: 0.2, 2: 0.3, 3: 0.5, 6: 1, 9: 0.18, 12: 0.24, 18: 0.06 }), grit: 2.5, bright: 0.52, level: 1.06, turbo: 1, whine: 0, crackle: 0.2, lope: 22 },
};

export const TRAFFIC_VOICES: Record<TrafficType, { hz: number; tone: number; level: number }> = {
  car: { hz: 62, tone: 520, level: 0.5 },
  auto: { hz: 44, tone: 1250, level: 0.75 },
  bus: { hz: 33, tone: 420, level: 1 },
  truck: { hz: 37, tone: 460, level: 0.95 },
  motorcycle: { hz: 74, tone: 1100, level: 0.6 },
  ambulance: { hz: 50, tone: 560, level: 0.6 },
};

export interface Listener {
  x: number;
  z: number;
  heading: number;
}
export interface Heard {
  id: number;
  type: number;
  /** metres away */
  distance: number;
  /** −1 left … 1 right */
  pan: number;
  /** pitch ratio from closing or parting speed */
  doppler: number;
  /** its own speed, m/s */
  speed: number;
}

const RANGE = 45;
const SOUND = 343;

/** Keeps track of the vehicles around you between updates, so that each can be heard coming, passing and going. */
export class Passing {
  private readonly last = new Map<number, { x: number; z: number }>();
  private me: Listener | null = null;

  /** Nearest first, at most `max`. */
  hear(items: readonly { id: number; type: number; x: number; z: number }[], me: Listener, dt: number, max = 3): Heard[] {
    const out: Heard[] = [];
    const seen = new Set<number>();
    const mine = this.me && dt > 0 ? { x: (me.x - this.me.x) / dt, z: (me.z - this.me.z) / dt } : { x: 0, z: 0 };
    for (const t of items) {
      const dx = t.x - me.x;
      const dz = t.z - me.z;
      const d = Math.hypot(dx, dz);
      if (d > RANGE) continue;
      seen.add(t.id);
      const was = this.last.get(t.id);
      this.last.set(t.id, { x: t.x, z: t.z });
      if (!was || dt <= 0) continue;
      const v = { x: (t.x - was.x) / dt, z: (t.z - was.z) / dt };
      const parting = d > 0.1 ? ((v.x - mine.x) * dx + (v.z - mine.z) * dz) / d : 0;
      out.push({
        id: t.id,
        type: t.type,
        distance: d,
        pan: Math.max(-1, Math.min(1, (dx * Math.cos(me.heading) - dz * Math.sin(me.heading)) / 12)),
        doppler: SOUND / (SOUND + Math.max(-90, Math.min(90, parting))),
        speed: Math.hypot(v.x, v.z),
      });
    }
    for (const id of this.last.keys()) if (!seen.has(id)) this.last.delete(id);
    this.me = { ...me };
    return out.sort((a, b) => a.distance - b.distance).slice(0, max);
  }
}

/** Loudness of a passing vehicle: full at 3 m, gone at the edge of hearing. */
export const passingLevel = (d: number) => Math.max(0, Math.min(1, 3 / Math.max(3, d) - 3 / RANGE)) / (1 - 3 / RANGE);
