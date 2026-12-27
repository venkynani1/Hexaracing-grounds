/**
 * People a car can hit: those walking along the footpaths, and those crossing at zebra crossings while the signal holds the
 * traffic at red. Where each one is depends only on the map, the seed and the simulation time, so the server and every
 * phone agree without sending anyone's position. People at stalls, shops and bus stops stand behind something solid.
 */
import { createRng } from '../rng';
import type { AreaIndex } from '../map/areas';
import { CAR_BOX } from './collide';
import { CROSSING, layoutCrossings } from './crossings';
import { edgesNear, nearestEdge, SIGNAL_CYCLE_MS, SIGNAL_TIMING, signalGroup, type RoadNetwork } from './road';
import type { VehicleState } from './vehicle';

/** The one rule about people: hit someone and the car stops, with a penalty. */
export const ACCIDENT = {
  /** Slower than this, people simply step aside, m/s. */
  minSpeed: 2.5,
  /** How long the car is held, ms. */
  stopMs: 2_000,
  /** Time to drive clear afterwards before another accident can count, ms. */
  safeMs: 3_000,
} as const;

export type DistrictId = 'old' | 'market' | 'coast' | 'residential' | 'it' | 'outskirts';
/** How busy the footpaths of each part of the city are. */
export const PEOPLE_DENSITY: Record<DistrictId, number> = { old: 1, market: 1.3, coast: 0.8, residential: 0.6, it: 0.7, outskirts: 0.35 };

const NAMED: [DistrictId, string][] = [
  ['market', 'Sowcarpet|Parrys Corner|George Town|Evening Bazaar|Park Town|Periamet|T\\. ?Nagar|Theagaraya'],
  ['old', 'Triplicane|Mylapore|Royapettah|Chintadripet|Vepery|Choolai|Pulianthope|Vallalar|Saidapet|Mandaveli|Alandur|Government Estate|Chepauk|Island'],
  ['coast', 'Santhome|Besant|Foreshore|Mattankuppam|MRC|Kottivakkam|Palavakkam|Neelankarai|Injambakkam|Panaiyur|Akkarai|Kanathur|Muttukaadu|Lock Nagar|Mahabalipuram'],
  ['it', 'Taramani|Perungudi|Kandanchavadi|Thoraipakkam|Karapakkam|Metukuppam|Okkiyampet|Sholinganallur|Semmancheri|Navalur|Siruseri|Guindy|Jeppiar|TNHB$'],
  ['outskirts', 'Kelambakkam|Padur|Kazhipattur|Thazhambur|Pallikaranai|Perumbakkam|Jalladiampet|Vandalur|Medavakkam'],
];
const RULES = NAMED.map(([id, names]) => [id, new RegExp(names)] as const);

export function districtIdAt(areas: AreaIndex | undefined, x: number, z: number): DistrictId {
  const a = areas?.at(x, z);
  if (!a) return z < 6000 ? 'outskirts' : 'residential';
  for (const [id, re] of RULES) if (re.test(a.name)) return id;
  return a.kind === 'village' || a.kind === 'hamlet' ? 'outskirts' : 'residential';
}

/** Someone walking up and down one stretch of footpath. */
export interface Walk {
  ax: number;
  az: number;
  fx: number;
  fz: number;
  /** usable stretch and its length */
  from: number;
  len: number;
  /** m/s */
  speed: number;
  phase: number;
  /** metres to the left of the road's centre line */
  off: number;
}

/** Someone who crosses at each red signal, and waits on the other side for the next one. */
export interface Cross {
  /** footpath end */
  x: number;
  z: number;
  /** direction and distance across the carriageway */
  dx: number;
  dz: number;
  len: number;
  speed: number;
  phase: number;
  /** add to the simulation time: the red begins at every multiple of the signal cycle */
  shift: number;
  /** ms between the red and the first step */
  delay: number;
}

export interface Pedestrian {
  x: number;
  z: number;
  yaw: number;
  /** m/s; 0 while waiting */
  speed: number;
  /** a number of their own */
  key: number;
  /** on the carriageway */
  crossing: boolean;
}

/** The first step waits for cars that passed the line on amber. */
const DELAY = 2_500;

export class Walkers {
  private readonly walks = new Map<number, Walk[]>();
  private readonly crosses = new Map<number, Cross[]>();
  private atLights: Map<number, { x: number; z: number; node: number; heading: number }> | null = null;

  constructor(
    private readonly net: RoadNetwork,
    private readonly areas: AreaIndex | undefined,
    private readonly seed: string,
  ) {}

  private density(id: number) {
    const e = this.net.edges[id]!;
    const a = this.net.nodes[e.a]!;
    const b = this.net.nodes[e.b]!;
    return PEOPLE_DENSITY[districtIdAt(this.areas, (a.x + b.x) / 2, (a.z + b.z) / 2)];
  }

  /** Walkers of one road: only on stretches of footpath with no side road across them. */
  walksOn(id: number): Walk[] {
    const hit = this.walks.get(id);
    if (hit) return hit;
    const out: Walk[] = [];
    this.walks.set(id, out);
    const net = this.net;
    const e = net.edges[id]!;
    if (e.cls < 1 || e.cls > 4 || e.length < 40) return out;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const [fx, fz] = [(b.x - a.x) / e.length, (b.z - a.z) / e.length];
    const rng = createRng(this.seed, `walk:${id}`);
    const density = this.density(id);
    for (const side of e.oneway ? [1] : [1, -1]) {
      const off = side * (e.halfWidth + 1.7);
      const ok = (d: number) => {
        const n = nearestEdge(net, a.x + fx * d - fz * off, a.z + fz * d + fx * off, 40);
        return n.edge === id || n.clearance > 1.2;
      };
      let from = -1;
      const end = e.length - b.radius - 4;
      for (let d = a.radius + 4; d <= end + 8; d += 8) {
        const good = d <= end && ok(d);
        if (good && from < 0) from = d;
        if (good || from < 0) continue;
        const len = d - 8 - from;
        if (len > 16) {
          const n = Math.floor((len / 26) * density + rng.next());
          for (let i = 0; i < n; i++) out.push({ ax: a.x, az: a.z, fx, fz, from, len, speed: 0.95 + rng.next() * 0.55, phase: rng.next() * 2 * len, off: off + (rng.next() - 0.5) * 1.5 });
        }
        from = -1;
      }
    }
    return out;
  }

  /**
   * People at the zebra crossing where this road meets a signal. One-way carriageways only: on a two-way road, cars turning
   * in from a green side road would meet them, and nobody could tell that driver to expect it.
   */
  crossesOn(id: number): Cross[] {
    const hit = this.crosses.get(id);
    if (hit) return hit;
    const out: Cross[] = [];
    this.crosses.set(id, out);
    const net = this.net;
    if (!this.atLights) {
      this.atLights = new Map();
      for (const list of layoutCrossings(net).values())
        for (const a of list) if (net.edges[a.edge]!.oneway && a.stripes.length && a.pole) this.atLights.set(a.edge, a);
    }
    const c = this.atLights.get(id);
    if (!c) return out;
    const half = net.edges[id]!.halfWidth;
    const [hx, hz] = [Math.sin(c.heading), Math.cos(c.heading)];
    const mid = CROSSING.gap + CROSSING.depth / 2;
    const rng = createRng(this.seed, `cross:${id}`);
    const offset = createRng(this.seed, `signal:${c.node}`).int(SIGNAL_CYCLE_MS);
    const axis = signalGroup(net, c.node, c.heading);
    const red = SIGNAL_TIMING.greenMs + SIGNAL_TIMING.amberMs + (axis === 'NS' ? 0 : SIGNAL_CYCLE_MS / 2);
    const n = 1 + Math.round(this.density(id) + rng.next());
    for (let i = 0; i < n; i++) {
      const along = mid + (rng.next() - 0.5) * (CROSSING.depth - 1);
      const [from, to] = [half + 0.9 + rng.next() * 0.6, half + 0.5];
      const at = (o: number): [number, number] => [c.x + hx * along - hz * o, c.z + hz * along + hx * o];
      const [x, z] = at(from);
      const [qx, qz] = at(-to);
      // Both ends must be a place to stand.
      if (nearestEdge(net, x, z, 40).clearance < 0.4 || nearestEdge(net, qx, qz, 40).clearance < 0.4) continue;
      out.push({ x, z, dx: hz, dz: -hx, len: from + to, speed: 1.2 + rng.next() * 0.4, phase: rng.next() * 6, shift: offset - red + SIGNAL_CYCLE_MS, delay: DELAY + rng.next() * 3_000 });
    }
    return out;
  }

  walkAt(w: Walk, ms: number): Pedestrian {
    const q = (((w.phase + (w.speed * ms) / 1000) % (2 * w.len)) + 2 * w.len) % (2 * w.len);
    const back = q > w.len;
    const d = w.from + (back ? 2 * w.len - q : q);
    return { x: w.ax + w.fx * d - w.fz * w.off, z: w.az + w.fz * d + w.fx * w.off, yaw: Math.atan2(w.fx, w.fz) + (back ? Math.PI : 0), speed: w.speed, key: Math.round(w.phase * 1000), crossing: false };
  }

  crossAt(c: Cross, ms: number): Pedestrian {
    const t = ms + c.shift;
    const cycle = Math.floor(t / SIGNAL_CYCLE_MS);
    const over = cycle % 2 !== 0; // out on one red, back on the next
    const done = Math.max(0, Math.min(c.len, ((t - cycle * SIGNAL_CYCLE_MS - c.delay) / 1000) * c.speed));
    const d = over ? c.len - done : done;
    const walking = done > 0 && done < c.len;
    // Waiting people look at the road they are about to cross.
    const outward = done >= c.len ? over : !over;
    return { x: c.x + c.dx * d, z: c.z + c.dz * d, yaw: Math.atan2(c.dx, c.dz) + (outward ? 0 : Math.PI), speed: walking ? c.speed : 0, key: Math.round(c.phase * 1000) + 7, crossing: walking && d > 1 && d < c.len - 0.5 };
  }

  /** Everyone on the roads listed. */
  *on(edges: readonly number[], ms: number): Generator<Pedestrian> {
    for (const id of edges) {
      for (const w of this.walksOn(id)) yield this.walkAt(w, ms);
      for (const c of this.crossesOn(id)) yield this.crossAt(c, ms);
    }
  }

  /** Is this car driving into someone? */
  struck(s: VehicleState, ms: number): boolean {
    if (Math.hypot(s.vx, s.vz) < ACCIDENT.minSpeed) return false;
    const [sin, cos] = [Math.sin(s.heading), Math.cos(s.heading)];
    for (const p of this.on(edgesNear(this.net, s.x, s.z, 8), ms)) {
      const [dx, dz] = [p.x - s.x, p.z - s.z];
      if (Math.abs(dx * sin + dz * cos) < CAR_BOX.length / 2 && Math.abs(dx * cos - dz * sin) < CAR_BOX.width / 2) return true;
    }
    return false;
  }
}
