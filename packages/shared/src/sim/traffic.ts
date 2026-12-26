/**
 * Server-simulated traffic. One shared traffic state for the whole world: every client near a junction sees
 * the same queue. Deterministic given (network, seed, obstacle positions).
 */
import { modelOf } from './trafficModels';
import { createRng, hash32, type Rng } from '../rng';
import {
  deEnds,
  deHeading,
  deReverse,
  deStart,
  deStop,
  lanePoint,
  signalGroup,
  signalState,
  type RoadNetwork,
  type SignalColor,
} from './road';

export const TRAFFIC_TYPES = {
  car: { code: 0, length: 4.5, width: 1.8, speedMul: 1.0, accel: 2.5 },
  motorcycle: { code: 1, length: 2.2, width: 0.8, speedMul: 1.05, accel: 3.0 },
  bus: { code: 2, length: 11, width: 2.5, speedMul: 0.75, accel: 1.4 },
  auto: { code: 4, length: 2.7, width: 1.35, speedMul: 0.72, accel: 2.0 },
  truck: { code: 3, length: 9, width: 2.4, speedMul: 0.7, accel: 1.3 },
  ambulance: { code: 5, length: 5.4, width: 1.9, speedMul: 1.2, accel: 2.6 },
} as const;
export type TrafficType = keyof typeof TRAFFIC_TYPES;
export const TRAFFIC_TYPE_BY_CODE: TrafficType[] = ['car', 'motorcycle', 'bus', 'truck', 'auto', 'ambulance'];

export interface Connector {
  toDe: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Where the two lanes' lines meet: the turn is a curve that starts and ends along them. */
  cx: number;
  cz: number;
  len: number;
}

export interface TrafficAgent {
  id: number;
  type: TrafficType;
  de: number;
  lane: number;
  /** Lateral lane position (fractional while changing lanes). */
  laneF: number;
  s: number;
  speed: number;
  /** Desired cruising factor (driver personality). */
  cruise: number;
  conn: Connector | null;
  /** Edge picked for the junction ahead (chosen early so the driver can indicate), and which way that turns. */
  next?: number;
  turn: Turn;
  /** Two-wheeler riding between lanes: the lateral position it holds, in lanes. */
  slip?: number;
  /** A stop at the kerb this driver is making: where, and once stopped, until when. */
  halt?: { s: number; until?: number };
  /** Directed edge whose bus stop has been dealt with. */
  served?: number;
  /** Indicating to pull out after a stop, until this time. */
  leaving?: number;
  /** An ambulance is close behind. */
  yielding?: boolean;
  /** Seconds at a standstill. */
  wait?: number;
  /** Sideways speed, m/s, left positive: the vehicle points where it is going. */
  drift?: number;
  /** Set when an obstacle forced a stop this tick (debug/telemetry). */
  blocked: boolean;
}

/** −1 left, 1 right (indicator on), 0 straight on. */
export type Turn = -1 | 0 | 1;
/** Drivers indicate this far before the stop line, m. */
const INDICATE_AT = 45;

export interface TrafficPose {
  id: number;
  type: TrafficType;
  x: number;
  z: number;
  heading: number;
  speed: number;
  turn: Turn;
}

/** Something in the road that traffic must not hit; moving things carry their velocity. */
export interface Obstacle {
  x: number;
  z: number;
  vx?: number;
  vz?: number;
}

export type SignalFn = (nodeId: number, heading: number, simMs: number) => SignalColor;

export interface TrafficOptions {
  seed: string | number;
  count: number;
  /** Directed edges where no traffic spawns initially (e.g. squad spawn grid). */
  excludeDe?: number[];
  /** If given, traffic only spawns on these directed edges (e.g. the course corridors of a large map). */
  spawnDe?: number[];
  signal?: SignalFn;
  /** Spawn only this vehicle type (visual vertical slice). Default: the seeded mix. */
  onlyType?: TrafficType;
  /** Custom spawn mix (weights per type, visual vertical slice). Default: the seeded server mix. */
  mix?: Partial<Record<TrafficType, number>>;
}

/** Which way a driver turns from one directed edge into the next; gentle bends don't count. */
function turnOf(net: RoadNetwork, fromDe: number, toDe: number): Turn {
  const d = deHeading(net, toDe) - deHeading(net, fromDe);
  const a = Math.atan2(Math.sin(d), Math.cos(d));
  return Math.abs(a) < 0.5 ? 0 : a > 0 ? 1 : -1;
}

/** Path through a junction: leaves along the old lane, arrives along the new one. */
function connect(toDe: number, from: { x: number; z: number; heading: number }, to: { x: number; z: number; heading: number }): Connector {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const span = Math.max(1, Math.hypot(dx, dz));
  const fx = Math.sin(from.heading);
  const fz = Math.cos(from.heading);
  const tx = Math.sin(to.heading);
  const tz = Math.cos(to.heading);
  const det = tx * fz - tz * fx;
  // Distance along each lane to where they meet; only a corner that lies ahead of one and behind the other is a turn.
  const along = Math.abs(det) > 0.15 ? (tx * dz - tz * dx) / det : -1;
  const back = Math.abs(det) > 0.15 ? (fz * dx - fx * dz) / det : -1;
  const curve = along > 0 && back > 0 && along < span * 1.5 && back < span * 1.5;
  const cx = curve ? from.x + fx * along : (from.x + to.x) / 2;
  const cz = curve ? from.z + fz * along : (from.z + to.z) / 2;
  // Length of a quadratic curve, close enough: mean of its chord and its control polygon.
  const poly = Math.hypot(cx - from.x, cz - from.z) + Math.hypot(to.x - cx, to.z - cz);
  return { toDe, ax: from.x, az: from.z, bx: to.x, bz: to.z, cx, cz, len: Math.max(1, (2 * span + poly) / 3) };
}

const IDM = { comfortDecel: 3, stopDecel: 4 };

/** How people drive: distance they keep, speed they choose, how readily they change lane, and what amber means. */
const DRIVERS = {
  careful: { headway: 1.7, minGap: 3, speed: 0.9, change: 0.01, amber: 1 },
  normal: { headway: 1.2, minGap: 2.5, speed: 1, change: 0.02, amber: 1 },
  impatient: { headway: 0.8, minGap: 1.7, speed: 1.1, change: 0.045, amber: 0.55 },
} as const;
export type DriverKind = keyof typeof DRIVERS;

/** The driver goes with the vehicle id, like its model. Autos and two-wheelers push more, buses less. */
export function driverOf(type: TrafficType, id: number): DriverKind {
  if (type === 'ambulance') return 'impatient';
  const k = ((Math.imul(id ^ 0x5bd1, 0x85ebca6b) >>> 9) % 1000) / 1000 + (type === 'auto' ? 0.2 : type === 'motorcycle' ? 0.12 : type === 'bus' ? -0.25 : 0);
  return k < 0.28 ? 'careful' : k > 0.74 ? 'impatient' : 'normal';
}

/** Where city buses stop on a directed edge (metres along it), if they do. Same for everyone, from the map alone. */
export function busStopAt(net: RoadNetwork, de: number): number | null {
  const e = net.edges[de >> 1]!;
  if (e.length < 130 || (e.oneway && de & 1) || hash32(`${net.version}#busstop${de}`) % 5 > 1) return null;
  return deStart(net, de) + (deStop(net, de) - deStart(net, de)) * 0.55;
}

/** Share of the traffic that is on the road: an evening rush builds as the light goes, then eases before the finish. */
export function trafficDemand(elapsedMs: number): number {
  const m = elapsedMs / 60_000;
  const ramp = (from: number, to: number) => Math.max(0, Math.min(1, (m - from) / (to - from)));
  return 0.8 + 0.2 * ramp(17, 22) - 0.12 * ramp(42, 47);
}
/** After this long at a standstill a driver noses out in front of crossing traffic; after the longer one it is a jam. */
const NOSE_OUT_S = 5;
const JAMMED_S = 75;
/** Traffic appears and leaves only this far from any player, m. */
const OUT_OF_SIGHT = 420;
/** Lateral speed of a lane change, lanes per second, and how close to the kerb a stopping vehicle pulls. */
const LANE_RATE = 0.8;
const KERB = 0.2;

/** Junctions per square kilometre around each edge, relative to the typical one. */
function busyness(net: RoadNetwork): Float32Array {
  const CELL = 900;
  const cells = new Map<string, number>();
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  net.nodes.forEach((n, i) => {
    if (net.out[i]!.length > 2) cells.set(key(n.x, n.z), (cells.get(key(n.x, n.z)) ?? 0) + 1);
  });
  const raw = net.edges.map((e) => cells.get(key((net.nodes[e.a]!.x + net.nodes[e.b]!.x) / 2, (net.nodes[e.a]!.z + net.nodes[e.b]!.z) / 2)) ?? 0);
  const typical = Math.max(1, [...raw].sort((a, b) => a - b)[raw.length >> 1]!);
  return Float32Array.from(raw, (n) => Math.max(0.5, Math.min(1.8, n / typical)));
}

/** Paths that cross or oppose, rather than follow one another. */
const crossing = (a: TrafficPose, b: TrafficPose) => Math.cos(a.heading - b.heading) < 0.8;

export class TrafficSystem {
  readonly agents: TrafficAgent[] = [];
  private readonly rng: Rng;
  private readonly signal: SignalFn;

  constructor(
    private readonly net: RoadNetwork,
    opts: TrafficOptions,
  ) {
    this.rng = createRng(opts.seed, 'traffic');
    const seed = opts.seed;
    this.signal = opts.signal ?? ((node, heading, ms) => signalState(node, signalGroup(net, node, heading), ms, seed));
    this.exclude = new Set(opts.excludeDe ?? []);
    this.busy = busyness(net);
    this.spawnPool = this.slots(opts.spawnDe);
    this.onlyType = opts.onlyType;
    this.mix = opts.mix;
    this.spawn(opts.count);
  }

  private readonly exclude: Set<number>;
  private readonly onlyType: TrafficType | undefined;
  private readonly mix: Partial<Record<TrafficType, number>> | undefined;
  /** How busy each edge's neighbourhood is, 0.5–1.8: from how dense its junctions are. */
  private readonly busy: Float32Array;
  /** Share of all vehicles that should be on the road now (see `trafficDemand`). */
  demand = 1;
  private readonly parked: TrafficAgent[] = [];
  private seenFrom: readonly { x: number; z: number }[] = [];
  private ticks = 0;
  /** Closed edge ids (Route Lockdown): traffic never turns into them. */
  blockedEdges = new Set<number>();
  /** Per-edge speed multiplier (Traffic Shock). */
  edgeSpeedMul = new Map<number, number>();
  private readonly spawnPool: { de: number; lane: number; s: number }[];
  private nextId = 1;

  private slots(only?: number[]) {
    const net = this.net;
    const slots: { de: number; lane: number; s: number }[] = [];
    const des = only ?? [...Array(net.edges.length * 2).keys()];
    for (const de of des) {
      const e = net.edges[de >> 1]!;
      if (this.exclude.has(de) || (e.oneway && de & 1)) continue;
      const s0 = deStart(net, de);
      const s1 = deStop(net, de);
      for (let lane = 0; lane < e.lanes; lane++) for (let s = s0 + 6; s < s1 - 10; s += 24) slots.push({ de, lane, s });
    }
    return slots;
  }

  private spawn(count: number) {
    // Weighted draw without replacement: busy districts fill up first.
    const slots = this.spawnPool
      .map((sl) => ({ sl, key: Math.log(1 - this.rng.next()) / this.busy[sl.de >> 1]! }))
      .sort((a, b) => b.key - a.key)
      .map((k) => k.sl);
    const ambulances = this.onlyType || this.mix ? 0 : Math.round(count / 180);
    for (let i = 0; i < Math.min(count, slots.length); i++) {
      const r = this.rng.next();
      let type: TrafficType = this.onlyType ?? (r < 0.12 ? 'auto' : r < 0.5 ? 'car' : r < 0.85 ? 'motorcycle' : r < 0.92 ? 'bus' : 'truck');
      if (this.mix) {
        const entries = Object.entries(this.mix) as [TrafficType, number][];
        let acc = r * entries.reduce((a, [, w]) => a + w, 0);
        for (const [t, w] of entries) if ((acc -= w) <= 0) {
          type = t;
          break;
        }
      }
      if (i < ambulances) type = 'ambulance';
      const sl = slots[i]!;
      this.agents.push({ id: this.nextId++, type, de: sl.de, lane: sl.lane, laneF: sl.lane, s: sl.s, speed: 0, cruise: 0.85 + this.rng.next() * 0.2, conn: null, blocked: false, turn: 0 });
    }
  }

  private hidden(x: number, z: number, range: number) {
    return this.seenFrom.every((o) => (o.x - x) ** 2 + (o.z - z) ** 2 > range * range);
  }

  /** Vehicles join and leave far from every player, a few a second, until the road is as full as the hour asks. */
  private followDemand() {
    const all = this.agents.length + this.parked.length;
    const want = Math.round(all * this.demand);
    if (this.agents.length > want) {
      const i = this.rng.int(this.agents.length);
      const a = this.agents[i]!;
      const p = this.pose(a);
      if (a.type !== 'ambulance' && this.hidden(p.x, p.z, OUT_OF_SIGHT)) (this.agents.splice(i, 1), this.parked.push(a));
    } else if (this.agents.length < want) {
      const a = this.parked.pop()!;
      if (this.respawn(a)) this.agents.push(a);
      else this.parked.push(a);
    }
  }

  /** Move an agent that hit a sink (no legal exit) back to a free spawn slot. Deterministic. */
  private respawn(a: TrafficAgent): boolean {
    for (let tries = 0; tries < 20 && this.spawnPool.length; tries++) {
      const sl = this.spawnPool[this.rng.int(this.spawnPool.length)]!;
      const clear = this.agents.every((b) => b === a || b.conn || b.de !== sl.de || b.lane !== sl.lane || Math.abs(b.s - sl.s) > 15);
      if (!clear) continue;
      const at = lanePoint(this.net, sl.de, sl.lane, sl.s);
      if (!this.hidden(at.x, at.z, OUT_OF_SIGHT)) continue;
      Object.assign(a, { de: sl.de, lane: sl.lane, laneF: sl.lane, s: sl.s, speed: 0, conn: null, next: undefined, turn: 0, slip: undefined, halt: undefined, served: undefined, leaving: undefined, drift: 0 });
      return true;
    }
    a.speed = 0;
    return false;
  }

  /** Seeded weighted choice of the next edge: major roads are preferred, no U-turns unless it's a dead end. */
  private chooseNext(a: TrafficAgent, toId: number): number | null {
    const net = this.net;
    const legal = net.out[toId]!;
    const open = legal.filter((d) => !this.blockedEdges.has(d >> 1));
    let options = open.filter((d) => d !== deReverse(a.de));
    if (!options.length) options = open.length ? open : legal;
    if (!options.length) return null;
    const w = options.map((d) => this.busy[d >> 1]! / (1 + net.edges[d >> 1]!.cls));
    let r = this.rng.next() * w.reduce((x, y) => x + y, 0);
    for (let i = 0; i < options.length; i++) if ((r -= w[i]!) <= 0) return options[i]!;
    return options[options.length - 1]!;
  }

  pose(a: TrafficAgent): TrafficPose {
    if (a.conn) {
      const c = a.conn;
      const t = Math.min(1, a.s / c.len);
      const u = 1 - t;
      const dx = u * (c.cx - c.ax) + t * (c.bx - c.cx);
      const dz = u * (c.cz - c.az) + t * (c.bz - c.cz);
      return {
        id: a.id,
        type: a.type,
        x: u * u * c.ax + 2 * u * t * c.cx + t * t * c.bx,
        z: u * u * c.az + 2 * u * t * c.cz + t * t * c.bz,
        heading: Math.atan2(dx, dz),
        speed: a.speed,
        turn: a.turn,
      };
    }
    const p = lanePoint(this.net, a.de, a.laneF, a.s);
    return { id: a.id, type: a.type, x: p.x, z: p.z, heading: p.heading - Math.max(-0.22, Math.min(0.22, (a.drift ?? 0) / Math.max(a.speed, 3))), speed: a.speed, turn: a.turn };
  }

  poses(): TrafficPose[] {
    return this.agents.map((a) => this.pose(a));
  }

  /** Gap (m) to the nearest blocking thing ahead of `a`, and the speed of that thing. */
  private gapAhead(
    a: TrafficAgent,
    simMs: number,
    obstacles: readonly Obstacle[],
    poses: Map<number, TrafficPose>,
    byDe: Map<number, TrafficAgent[]>,
    onConn: TrafficAgent[],
  ) {
    const net = this.net;
    const me = modelOf(a.type, a.id);
    const impatient = (a.wait ?? 0) > NOSE_OUT_S;
    let gap = Infinity;
    let leadSpeed = 0;
    const consider = (g: number, v: number) => {
      if (g < gap) (gap = g), (leadSpeed = v);
    };
    if (!a.conn) {
      const stopS = deStop(net, a.de);
      // Leaders on the same directed edge, same (or target) lane.
      for (const b of byDe.get(a.de) ?? []) {
        if (b === a || b.s <= a.s) continue;
        // Between lanes only the real outlines matter; otherwise a lane belongs to whoever is in it or moving into it.
        const beside = Math.abs(b.laneF - a.laneF) * net.laneWidth > (me.width + modelOf(b.type, b.id).width) / 2 + 0.2;
        if (beside && (a.slip !== undefined || b.slip !== undefined || a.lane !== b.lane)) continue;
        consider(b.s - a.s - (me.length + modelOf(b.type, b.id).length) / 2, b.speed);
      }
      // Traffic signal at the end of this edge.
      const { to } = deEnds(net, a.de);
      if (to.signal) {
        const col = this.signal(to.id, deHeading(net, a.de), simMs);
        const dist = stopS - a.s - me.length / 2;
        const canStop = (a.speed * a.speed) / (2 * IDM.stopDecel) <= dist + 1;
        // An ambulance passes a red once it has slowed (see `step`). Impatient drivers run a late amber.
        const amber = DRIVERS[driverOf(a.type, a.id)].amber;
        if (a.type !== 'ambulance' && (col === 'R' || (col === 'A' && canStop && dist > (1 - amber) * 45))) consider(dist, 0);
      }
      // Agents on junction connectors just ahead (junction box occupied).
      if (a.s > stopS - 60) for (const b of onConn) {
        if (b === a) continue;
        const p = poses.get(b.id)!;
        if (impatient && crossing(poses.get(a.id)!, p)) continue;
        const ahead = this.along(a, poses.get(a.id)!, p);
        if (ahead && ahead.lat < 2.2 && ahead.d > 0) consider(ahead.d - (me.length + modelOf(b.type, b.id).length) / 2, b.speed);
      }
      // Keep the junction clear: wait at the line while the road beyond is full.
      if (a.next !== undefined && a.s > stopS - 30 && !impatient) {
        const room = this.roomAt(a.next, a.lane, byDe);
        if (room.gap < me.length + 1 && room.speed < 2) consider(stopS - a.s - me.length / 2, 0);
      }
      if (a.halt) consider(a.halt.s - a.s + DRIVERS[driverOf(a.type, a.id)].minGap, 0);
    } else {
      const room = this.roomAt(a.conn.toDe, a.lane, byDe);
      if (room.gap < 60) consider(a.conn.len - a.s + room.gap - me.length / 2, room.speed);
      for (const b of onConn) {
        if (b === a) continue;
        const p = poses.get(b.id)!;
        // Two vehicles in each other's way: the one that has waited longer goes, so neither blocks the other for good.
        if (crossing(poses.get(a.id)!, p) && (impatient || (this.along(b, p, poses.get(a.id)!) && ((a.wait ?? 0) > (b.wait ?? 0) || ((a.wait ?? 0) === (b.wait ?? 0) && a.id < b.id))))) continue;
        const ahead = this.along(a, poses.get(a.id)!, p);
        if (ahead && ahead.lat < 2.2 && ahead.d > 0 && ahead.d < 30) consider(ahead.d - (me.length + modelOf(b.type, b.id).length) / 2, b.speed);
      }
    }
    // Squad cars (and any other dynamic obstacle) in our path.
    const pa = poses.get(a.id)!;
    for (const o of obstacles) {
      const ahead = this.along(a, pa, o);
      // Squad car ≈ 2 m wide: block until there is ≥ 1.1 m of side clearance.
      if (ahead && ahead.d > -1 && ahead.d < 45 && ahead.lat < me.width / 2 + 2.1) consider(Math.max(0, ahead.d) - me.length / 2 - 2.2, Math.max(0, (o.vx ?? 0) * Math.sin(pa.heading) + (o.vz ?? 0) * Math.cos(pa.heading)));
    }
    return { gap, leadSpeed };
  }

  /** Free road at the start of a directed edge, and how fast the last vehicle on it moves. */
  private roomAt(de: number, lane: number, byDe: Map<number, TrafficAgent[]>) {
    let gap = Infinity;
    let speed = 0;
    for (const b of byDe.get(de) ?? []) {
      if (Math.abs(b.laneF - lane) > 0.7) continue;
      const g = b.s - deStart(this.net, de) - modelOf(b.type, b.id).length / 2;
      if (g < gap) (gap = g), (speed = b.speed);
    }
    return { gap, speed };
  }

  private along(_a: TrafficAgent, pa: TrafficPose, p: { x: number; z: number }) {
    if(Math.abs(p.x-pa.x)>61||Math.abs(p.z-pa.z)>61)return null;
    const fx = Math.sin(pa.heading);
    const fz = Math.cos(pa.heading);
    const dx = p.x - pa.x;
    const dz = p.z - pa.z;
    const d = dx * fx + dz * fz;
    if (d <= -1 || d > 60) return null;
    return { d, lat: Math.abs(dx * fz - dz * fx) };
  }

  step(dt: number, simMs: number, obstacles: readonly Obstacle[] = []) {
    const net = this.net;
    this.seenFrom = obstacles;
    if (++this.ticks % 5 === 0) this.followDemand();
    const poses = new Map<number, TrafficPose>();
    const byDe = new Map<number, TrafficAgent[]>();
    const onConn: TrafficAgent[] = [];
    for (const a of this.agents) {
      poses.set(a.id, this.pose(a));
      if (a.conn) onConn.push(a);
      else {
        let list = byDe.get(a.de);
        if (!list) byDe.set(a.de, (list = []));
        list.push(a);
      }
    }
    this.makeWay(byDe);
    const accels = this.agents.map((a) => {
      const t = TRAFFIC_TYPES[a.type];
      const driver = DRIVERS[driverOf(a.type, a.id)];
      const limit = (a.conn ? net.edges[a.conn.toDe >> 1]! : net.edges[a.de >> 1]!).speedLimit;
      let v0 = limit * t.speedMul * a.cruise * driver.speed * (a.yielding ? 0.6 : 1) * (a.conn ? 0.6 : 1) * (this.edgeSpeedMul.get((a.conn ? a.conn.toDe : a.de) >> 1) ?? 1);
      // Walking the bike through a queue, or an ambulance nosing into a junction on red.
      if (a.slip !== undefined) v0 = Math.min(v0, 6.5);
      if (a.type === 'ambulance' && !a.conn && deStop(net, a.de) - a.s < 25 && deEnds(net, a.de).to.signal) v0 = Math.min(v0, 5);
      const { gap, leadSpeed } = this.gapAhead(a, simMs, obstacles, poses, byDe, onConn);
      const v = a.speed;
      let acc = t.accel * (1 - Math.pow(v / v0, 4));
      a.blocked = false;
      if (gap < Infinity) {
        const dv = v - leadSpeed;
        const sStar = driver.minGap + v * driver.headway + (v * dv) / (2 * Math.sqrt(t.accel * IDM.comfortDecel));
        acc -= t.accel * Math.pow(Math.max(sStar, 0) / Math.max(gap, 0.1), 2);
        if (gap < 1) a.blocked = true;
      }
      return Math.max(-9, acc);
    });

    this.agents.forEach((a, i) => {
      a.speed = Math.max(0, a.speed + accels[i]! * dt);
      if (a.blocked && a.speed < 0.5) a.speed = 0;
      a.wait = a.speed < 0.2 ? (a.wait ?? 0) + dt : 0;
      // A jam nobody can see is cleared instead of growing all event long.
      if (a.wait > JAMMED_S && this.ticks % 20 === a.id % 20) {
        const p = poses.get(a.id)!;
        if (this.hidden(p.x, p.z, OUT_OF_SIGHT) && this.respawn(a)) return void (a.wait = 0);
      }
      let move = a.speed * dt;
      if (a.conn) {
        a.s += move;
        if (a.s >= a.conn.len) {
          const over = a.s - a.conn.len;
          a.de = a.conn.toDe;
          a.conn = null;
          a.turn = 0;
          a.s = deStart(net, a.de) + over;
        }
        return;
      }
      const stopS = deStop(net, a.de);
      const kerb = net.edges[a.de >> 1]!.lanes - 1;
      this.kerbStop(a, kerb, simMs);
      if (a.type === 'motorcycle') this.filter(a, byDe.get(a.de)!, kerb);
      // Move sideways to where this driver wants to be: only as fast as it is rolling.
      const target = a.slip ?? a.lane + (a.halt && a.lane === kerb ? KERB : 0);
      const before = a.laneF;
      if (a.laneF !== target) {
        const rate = Math.min(LANE_RATE, 0.2 + a.speed * 0.2) * dt;
        a.laneF += Math.sign(target - a.laneF) * Math.min(Math.abs(target - a.laneF), rate);
      } else if (!a.halt && a.slip === undefined && a.s < stopS - (a.yielding ? 15 : 60)) {
        if (a.yielding ? a.lane < kerb && this.rng.next() < 0.15 : a.speed < 6 && this.rng.next() < DRIVERS[driverOf(a.type, a.id)].change)
          this.tryLaneChange(a, a.yielding ? a.lane + 1 : undefined);
      }
      a.drift = (a.drift ?? 0) + (((a.laneF - before) * net.laneWidth) / dt - (a.drift ?? 0)) * Math.min(1, dt * 4);
      a.s += move;
      if (a.next === undefined && a.s > stopS - INDICATE_AT && a.s < stopS) {
        const n = this.chooseNext(a, deEnds(net, a.de).to.id);
        if (n !== null) (a.next = n), (a.turn = turnOf(net, a.de, n));
      }
      if (a.s >= stopS) {
        // Enter the junction: pick an outgoing edge (no U-turn), seeded.
        const { to } = deEnds(net, a.de);
        const planned = a.next !== undefined && !this.blockedEdges.has(a.next >> 1) ? a.next : null;
        const toDe = planned ?? this.chooseNext(a, to.id);
        a.next = undefined;
        a.halt = a.leaving = undefined;
        a.drift = 0;
        if (toDe === null) return void this.respawn(a);
        a.turn = turnOf(net, a.de, toDe);
        const lane = Math.min(a.lane, net.edges[toDe >> 1]!.lanes - 1);
        const from = lanePoint(net, a.de, a.laneF, stopS);
        const dest = lanePoint(net, toDe, lane, deStart(net, toDe));
        a.lane = lane;
        a.laneF = lane;
        a.slip = undefined;
        a.conn = connect(toDe, from, dest);
        a.s = a.s - stopS;
      }
    });
  }

  /** Everything ahead of an ambulance on its road slows and moves to the kerb; the ambulance keeps to the inside. */
  private makeWay(byDe: Map<number, TrafficAgent[]>) {
    for (const a of this.agents) a.yielding = false;
    for (const amb of this.agents) {
      if (amb.type !== 'ambulance' || amb.conn) continue;
      if (amb.lane > 0 && amb.laneF === amb.lane && this.rng.next() < 0.1) this.tryLaneChange(amb, amb.lane - 1);
      for (const b of byDe.get(amb.de)!) if (b !== amb && b.type !== 'ambulance' && b.s > amb.s && b.s - amb.s < 80) b.yielding = true;
    }
  }

  /** City buses call at bus stops; autos pull over now and then for a passenger. Both use the kerb lane. */
  private kerbStop(a: TrafficAgent, kerb: number, simMs: number) {
    if (a.leaving !== undefined && simMs > a.leaving) (a.leaving = undefined), (a.turn = 0);
    if (a.type !== 'bus' && a.type !== 'auto') return;
    const net = this.net;
    if (a.halt) {
      if (a.halt.until === undefined) {
        if (a.halt.s - a.s < 45) a.turn = -1;
        // Boxed in by traffic, or it could not reach the kerb: carry on.
        if (a.lane !== kerb && a.halt.s - a.s < 25) (a.halt = undefined), (a.turn = 0);
        else if (a.speed < 0.3 && a.halt.s - a.s < 4) a.halt.until = simMs + (a.type === 'bus' ? 8000 : 4000) + this.rng.int(a.type === 'bus' ? 8000 : 5000);
      } else if (simMs > a.halt.until && !a.yielding) {
        a.halt = undefined;
        a.turn = 1;
        a.leaving = simMs + 2500;
      }
      return;
    }
    if (a.type === 'bus') {
      if (a.served === a.de || !modelOf('bus', a.id).key.startsWith('bus-city')) return;
      const at = busStopAt(net, a.de);
      if (at === null || at < a.s + 5) a.served = a.de;
      else if (at - a.s < 110) {
        if (a.lane < kerb) return void (a.laneF === a.lane && this.tryLaneChange(a, a.lane + 1));
        a.served = a.de;
        a.halt = { s: at };
      }
    } else if (a.lane === kerb && a.speed > 3 && a.s + 90 < deStop(net, a.de) && this.rng.next() < 0.0008) a.halt = { s: a.s + 28 };
  }

  /** Two-wheelers ride between the lanes past slow or standing traffic, and settle back into a lane once it moves. */
  private filter(a: TrafficAgent, road: readonly TrafficAgent[], kerb: number) {
    const queue = (side: number, from: number, to: number) =>
      road.some((b) => b !== a && b.slip === undefined && Math.abs(b.laneF - side) < 0.75 && b.s - a.s > from && b.s - a.s < to && b.speed < 5);
    if (a.slip === undefined) {
      if (a.laneF !== a.lane || !queue(a.lane, 0, 16)) return;
      const e = this.net.edges[a.de >> 1]!;
      const shoulder = e.halfWidth - (e.oneway ? e.lanes / 2 : e.lanes) * this.net.laneWidth;
      // Between two lanes; on a single lane, along the kerb if the road is wide enough there.
      const gap = a.lane < kerb ? a.lane + 0.5 : a.lane > 0 ? a.lane - 0.5 : shoulder > 0.35 ? 0.43 : null;
      if (gap === null) return;
      // Someone else is already riding there, or a wide vehicle leaves no room.
      const taken = road.some((b) => b !== a && Math.abs(b.s - a.s) < 5 && Math.abs((b.slip ?? b.laneF) - gap) < 0.45);
      if (!taken) a.slip = gap;
    } else if (!queue(a.slip, -4, 14)) {
      const lane = Math.max(0, Math.min(kerb, a.lane));
      if (a.speed > 3 && road.every((b) => b === a || Math.abs(b.laneF - lane) > 0.7 || Math.abs(b.s - a.s) > 7)) a.slip = undefined;
    }
  }

  private tryLaneChange(a: TrafficAgent, to?: number) {
    const lanes = this.net.edges[a.de >> 1]!.lanes;
    if (lanes < 2) return;
    const target = to ?? (a.lane === 0 ? 1 : a.lane - 1);
    if (target < 0 || target >= lanes) return;
    const clear = this.agents.every((b) => b === a || b.conn || b.de !== a.de || b.lane !== target || Math.abs(b.s - a.s) > 14);
    if (clear) a.lane = target;
  }
}
