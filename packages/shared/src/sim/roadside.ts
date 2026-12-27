/**
 * Everything solid beside a real road, apart from the buildings: dividers, street lights, sign and signal poles, bus
 * shelters, and the railing behind the footpath that keeps cars on the street. The server, the client's prediction and
 * the renderer all read the positions from here, so what is drawn is what a car hits, on every graphics preset.
 */
import { createRng } from '../rng';
import type { RouteSign } from '../map/areas';
import type { WorldMap } from '../map/types';
import { layoutCrossings, type Approach } from './crossings';
import { CAR_BOX } from './collide';
import { edgesNear, nearestEdge, type RoadEdge, type RoadNetwork } from './road';
import { busStopAt } from './traffic';
import { applyImpact, forwardSpeed, type VehicleParams, type VehicleState } from './vehicle';

/** Railing line behind the footpath, metres from the edge of the carriageway. */
export const RAILING = 3.3;
/** Narrowest divider: half its width. */
const THIN = 0.15;
/** Carriageways further apart than this are separate roads, not two sides of one. */
const WIDEST = 26;
const STEP = 4;
/** Deepest overlap from the side that still counts as brushing along a divider, metres. */
const GLANCE = 0.9;
const CELL = 64;
const HL = CAR_BOX.length / 2;
const HW = CAR_BOX.width / 2;
const REACH = Math.hypot(HL, HW);

export interface DividerPart {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** half width; more than `THIN` where the two carriageways lie apart */
  half: number;
}
export interface Post {
  x: number;
  z: number;
  yaw: number;
}
export interface Furniture {
  lamps: Post[];
  /** twin-arm lights standing in the divider or on the right-hand verge */
  twins: Post[];
  signs: Post[];
  /** behind the railing, so never hit */
  palms: (Post & { s: number })[];
}
export interface Shelter {
  x: number;
  z: number;
  /** direction the open side faces: towards the road */
  yaw: number;
}

/** An upright rectangle: half length along its heading, half width across it. */
interface Solid {
  x: number;
  z: number;
  sin: number;
  cos: number;
  hl: number;
  hw: number;
  /** Part of a divider: turns a car aside unless it is hit square on the end. */
  line?: boolean;
}

/** Shelters stand where the traffic's buses really stop (`busStopAt`). */
export function sheltersOn(net: RoadNetwork, edge: number): Shelter[] {
  const e = net.edges[edge]!;
  const a = net.nodes[e.a]!;
  const b = net.nodes[e.b]!;
  const out: Shelter[] = [];
  for (const back of [0, 1]) {
    const s = busStopAt(net, edge * 2 + back);
    if (s === null || e.cls > 4 || e.cls === 0) continue;
    const [p, q] = back ? [b, a] : [a, b];
    const [fx, fz] = [(q.x - p.x) / e.length, (q.z - p.z) / e.length];
    const off = e.halfWidth + 2.9; // left of travel
    const [x, z] = [p.x + fx * s - fz * off, p.z + fz * s + fx * off];
    const n = nearestEdge(net, x, z, 40);
    if (n.edge !== edge && n.clearance < 2.5) continue;
    out.push({ x, z, yaw: Math.atan2(fz, -fx) });
  }
  return out;
}

/** Overlapping courses share roads: one board per title within 80 m. */
function standingSigns<T extends { title: string; x: number; z: number }>(all: readonly T[]): T[] {
  const kept: T[] = [];
  for (const s of all) if (!kept.some((k) => k.title === s.title && Math.hypot(k.x - s.x, k.z - s.z) < 80)) kept.push(s);
  return kept;
}
export const SIGN_BOARD = { place: { w: 5.6, h: 1.8, lift: 2.4 }, direction: { w: 7.2, h: 2.6, lift: 2.8 }, turn: -0.28 } as const;

const postsOf = (s: RouteSign) => {
  const yaw = s.heading + SIGN_BOARD.turn;
  const o = SIGN_BOARD[s.kind].w / 2 - 0.4;
  return [-o, o].map((k) => ({ x: s.x + k * Math.cos(yaw), z: s.z - k * Math.sin(yaw) }));
};

/** How far lane traffic reaches from the centre line of a carriageway: a divider must stay outside this. */
const laneReach = (net: RoadNetwork, e: RoadEdge) => (e.oneway ? (e.lanes - 1) / 2 : e.lanes - 0.5) * net.laneWidth + HW;

export class Roadside {
  readonly crossings: Map<number, Approach[]>;
  /** Place-name and direction boards, with both posts off the road. */
  readonly signs: RouteSign[];
  private readonly net: RoadNetwork;
  private readonly incident: number[][];
  private readonly parts = new Map<number, DividerPart[]>();
  private readonly furn = new Map<number, Furniture>();
  private readonly cells = new Map<string, Solid[]>();
  private readonly signPosts: { x: number; z: number }[];
  /** Station pads and the gate car park: the railing is open there. */
  private readonly open: { x: number; z: number; r: number }[];

  constructor(
    readonly map: WorldMap,
    private readonly seed: string | number,
    exclusions: readonly { x: number; z: number; r: number; site?: unknown }[],
  ) {
    const net = (this.net = map.net);
    this.open = exclusions.filter((e) => !e.site);
    this.crossings = layoutCrossings(net);
    this.incident = net.nodes.map(() => []);
    for (const e of net.edges) this.incident[e.a]!.push(e.id), this.incident[e.b]!.push(e.id);
    this.signs = standingSigns(map.signs ?? []).map((s) => this.offTheRoad(s));
    this.signPosts = this.signs.flatMap(postsOf);
  }

  /** Move a board away from the road it faces until neither post stands in a carriageway. */
  private offTheRoad(s: RouteSign): RouteSign {
    for (let k = 0; k < 24; k++) {
      const at = { ...s, x: s.x - Math.cos(s.heading) * k * 0.4, z: s.z + Math.sin(s.heading) * k * 0.4 };
      if (postsOf(at).every((p) => nearestEdge(this.net, p.x, p.z, 60).clearance > 0.5)) return at;
    }
    return s;
  }

  degree(node: number) {
    return this.incident[node]!.length;
  }
  maxHalf(node: number) {
    let m = 0;
    for (const id of this.incident[node]!) m = Math.max(m, this.net.edges[id]!.halfWidth);
    return m;
  }
  /** How far road furniture (markings, kerbs) stays back from a node. */
  trim(node: number, len: number) {
    const n = this.net.nodes[node]!;
    if (this.degree(node) >= 3 || n.signal) return Math.min(len * 0.45, Math.max(n.radius, this.maxHalf(node)) + 1.5);
    return 0;
  }

  /** True if (x,z) is clear of every carriageway except `own` by `margin` metres. */
  clearOf(x: number, z: number, own: number, margin: number) {
    const net = this.net;
    for (const id of edgesNear(net, x, z, 12)) {
      if (id === own) continue;
      const e = net.edges[id]!;
      if (segment(net, e, x, z).d - e.halfWidth < margin) return false;
    }
    return true;
  }

  /* ---------------- dividers ---------------- */

  /**
   * The divider to the right of a one-way carriageway whose opposite side runs beside it. The map gives each side its
   * own centre line, often closer together than the paved widths, so the divider runs down the middle of what is
   * between them. It stops wherever a road crosses, and where there is no room for both sides' traffic.
   */
  dividers(edge: number): DividerPart[] {
    const hit = this.parts.get(edge);
    if (hit) return hit;
    const net = this.net;
    const e = net.edges[edge]!;
    const out: DividerPart[] = [];
    this.parts.set(edge, out);
    if (!e.oneway || e.cls > 4 || e.length < 1) return out;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const fx = (b.x - a.x) / e.length;
    const fz = (b.z - a.z) / e.length;
    const n = Math.max(1, Math.ceil(e.length / STEP));
    let last: { x: number; z: number; half: number } | null = null;
    for (let i = 0; i <= n; i++) {
      const s = (e.length * i) / n;
      const p = this.middle(e, a.x + fx * s, a.z + fz * s, fx, fz);
      if (p && last && Math.abs(p.half - last.half) < 1.5 && Math.hypot(p.x - last.x, p.z - last.z) < STEP * 1.6)
        out.push({ ax: last.x, az: last.z, bx: p.x, bz: p.z, half: Math.min(p.half, last.half) });
      last = p;
    }
    // A few metres of divider standing alone between two gaps is only something to crash into.
    let from = 0;
    const kept: DividerPart[] = [];
    for (let i = 1; i <= out.length; i++) {
      const p = out[i - 1]!;
      const q = out[i];
      if (q && q.ax === p.bx && q.az === p.bz) continue;
      const run = out.slice(from, i);
      const reach = (x: number, z: number) => Math.min(Math.abs((x - a.x) * fx + (z - a.z) * fz), Math.abs((x - b.x) * fx + (z - b.z) * fz));
      if (run.length * STEP >= 14 || reach(run[0]!.ax, run[0]!.az) < 1 || reach(p.bx, p.bz) < 1) kept.push(...run);
      from = i;
    }
    this.parts.set(edge, kept);
    return kept;
  }

  /** Middle of the gap between this carriageway and the opposite one, beside a point on this centre line. */
  private middle(e: RoadEdge, x: number, z: number, fx: number, fz: number) {
    const net = this.net;
    const near = edgesNear(net, x, z, WIDEST);
    let other: RoadEdge | null = null;
    let sep = WIDEST;
    for (const id of near) {
      const o = net.edges[id]!;
      if (id === e.id || !o.oneway || o.cls > 4 || o.length < 1) continue;
      const p = net.nodes[o.a]!;
      const q = net.nodes[o.b]!;
      const gx = (q.x - p.x) / o.length;
      const gz = (q.z - p.z) / o.length;
      if (gx * fx + gz * fz > -0.9) continue;
      const t = (x - p.x) * gx + (z - p.z) * gz;
      if (t < -2 || t > o.length + 2) continue;
      const right = (p.x + gx * t - x) * fz - (p.z + gz * t - z) * fx;
      if (right > 0.5 && right < sep) (sep = right), (other = o);
    }
    // Both sides find the same divider: the lower id builds it.
    if (!other || e.id > other.id) return null;
    const half = Math.max(THIN, (sep - e.halfWidth - other.halfWidth) / 2);
    const mid = (e.halfWidth + sep - other.halfWidth) / 2;
    if (mid - half < laneReach(net, e) + 0.2 || sep - mid - half < laneReach(net, other) + 0.2) return null;
    const mx = x + fz * mid;
    const mz = z - fx * mid;
    for (const id of near) {
      if (id === e.id || id === other.id) continue;
      const o = net.edges[id]!;
      const at = segment(net, o, mx, mz);
      const p = net.nodes[o.a]!;
      const q = net.nodes[o.b]!;
      const side = (n: { x: number; z: number }) => (n.x - x) * fz - (n.z - z) * fx - mid;
      const along = Math.abs(((q.x - p.x) * fx + (q.z - p.z) * fz) / (o.length || 1));
      const crosses = along < 0.9 && side(p) * side(q) < 0;
      if (at.d < half + (crosses ? o.halfWidth + 4 : laneReach(net, o))) return null;
    }
    return { x: mx, z: mz, half };
  }

  /* ---------------- street furniture ---------------- */

  furniture(edge: number): Furniture {
    const hit = this.furn.get(edge);
    if (hit) return hit;
    const net = this.net;
    const e = net.edges[edge]!;
    const out: Furniture = { lamps: [], twins: [], signs: [], palms: [] };
    this.furn.set(edge, out);
    if (e.length < 0.5) return out;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const fx = (b.x - a.x) / e.length;
    const fz = (b.z - a.z) / e.length;
    const t0 = this.trim(e.a, e.length);
    const seg = e.length - t0 - this.trim(e.b, e.length);
    if (seg < 2) return out;
    const hw = e.halfWidth;
    const rng = createRng(this.seed, `furn:${edge}`);
    const yaw = Math.atan2(fx, fz);
    /** left of travel a→b is positive */
    const at = (s: number, off: number) => ({ x: a.x + fx * (t0 + s) - fz * off, z: a.z + fz * (t0 + s) + fx * off });
    const medianSide = e.oneway && e.cls <= 1;
    if (e.cls <= 4 && seg > 4) {
      for (const side of medianSide ? [-1] : e.cls <= 1 ? [1, -1] : [1])
        for (let s = rng.next() * 34 + 2; s < seg - 2; s += 34) {
          let p = at(s, medianSide ? -(hw + 0.6) : side * (hw + 0.9));
          const inDivider = medianSide && this.nearDivider(p.x, p.z);
          if (inDivider) p = inDivider;
          else if (!this.clearOf(p.x, p.z, edge, 0.2)) continue;
          (medianSide ? out.twins : out.lamps).push({ ...p, yaw: yaw + (side * Math.PI) / 2 });
        }
      if (seg > 120 && rng.next() < 0.6) {
        const p = at(20 + rng.next() * (seg - 40), hw + 0.9);
        if (this.clearOf(p.x, p.z, edge, 0.2)) out.signs.push({ ...p, yaw: yaw + Math.PI });
      }
    }
    if (e.cls >= 1 && e.cls <= 4 && seg > 4)
      for (let s = rng.next() * 30 + 4; s < seg - 4; s += 26 + rng.next() * 14) {
        if (rng.next() > 0.32) continue;
        for (const side of medianSide ? [1] : [1, -1]) {
          if (rng.next() > 0.6) continue;
          const size = 0.7 + rng.next() * 0.5;
          const p = at(s, side * (hw + 5.5));
          // the crown (about 4 m across each way) must not hang over any road, this one included
          if (this.clearOf(p.x, p.z, -1, 4.2)) out.palms.push({ ...p, yaw: rng.next() * Math.PI * 2, s: size });
        }
      }
    return out;
  }

  inDivider(x: number, z: number) {
    for (const id of edgesNear(this.net, x, z, 14))
      for (const p of this.dividers(id)) {
        const dx = p.bx - p.ax;
        const dz = p.bz - p.az;
        const t = Math.max(0, Math.min(1, ((x - p.ax) * dx + (z - p.az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - p.ax - dx * t, z - p.az - dz * t) < p.half + 0.3) return true;
      }
    return false;
  }

  /** The nearest point in the middle of a divider within 6 m. */
  private nearDivider(x: number, z: number) {
    let best: { x: number; z: number } | null = null;
    let least = 6;
    for (const id of edgesNear(this.net, x, z, 10))
      for (const p of this.dividers(id)) {
        const m = { x: (p.ax + p.bx) / 2, z: (p.az + p.bz) / 2 };
        const d = Math.hypot(m.x - x, m.z - z);
        if (d < least) (least = d), (best = m);
      }
    return best;
  }

  /* ---------------- the railing ---------------- */

  private inOpen(x: number, z: number) {
    return this.open.some((o) => Math.hypot(o.x - x, o.z - z) < o.r);
  }

  /** Stretches of railing along one side of a road (1 = left of a→b), as distances from its start. */
  railing(edge: number, side: 1 | -1): [number, number][] {
    const net = this.net;
    const e = net.edges[edge]!;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    if (e.length < 2) return [];
    const fx = (b.x - a.x) / e.length;
    const fz = (b.z - a.z) / e.length;
    const off = side * (e.halfWidth + RAILING);
    const out: [number, number][] = [];
    const n = Math.max(1, Math.ceil(e.length / 2));
    const shelters = sheltersOn(net, edge);
    let from = -1;
    for (let i = 0; i <= n; i++) {
      const s = (e.length * i) / n;
      const x = a.x + fx * s - fz * off;
      const z = a.z + fz * s + fx * off;
      const clear = this.clearOf(x, z, edge, RAILING - 0.05) && !this.inOpen(x, z) && !shelters.some((q) => Math.hypot(q.x - x, q.z - z) < 3.6);
      if (clear && from < 0) from = s;
      if ((!clear || i === n) && from >= 0) {
        const to = clear ? s : (e.length * (i - 1)) / n;
        if (to - from > 0.5) out.push([from, to]);
        from = -1;
      }
    }
    return out;
  }

  /* ---------------- collision ---------------- */

  private near(x: number, z: number): Solid[] {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const key = `${cx},${cz}`;
    const hit = this.cells.get(key);
    if (hit) return hit;
    const out: Solid[] = [];
    const mx = (cx + 0.5) * CELL;
    const mz = (cz + 0.5) * CELL;
    const inside = (px: number, pz: number, r: number) => Math.abs(px - mx) < CELL / 2 + REACH + r && Math.abs(pz - mz) < CELL / 2 + REACH + r;
    const box = (px: number, pz: number, yaw: number, hl: number, hw: number, line = false) => {
      if (inside(px, pz, Math.max(hl, hw) + 1)) out.push({ x: px, z: pz, sin: Math.sin(yaw), cos: Math.cos(yaw), hl, hw, line });
    };
    const nodes = new Set<number>();
    for (const id of edgesNear(this.net, mx, mz, CELL / 2 + WIDEST)) {
      const e = this.net.edges[id]!;
      nodes.add(e.a).add(e.b);
      for (const p of this.dividers(id))
        box((p.ax + p.bx) / 2, (p.az + p.bz) / 2, Math.atan2(p.bx - p.ax, p.bz - p.az), Math.hypot(p.bx - p.ax, p.bz - p.az) / 2, p.half, true);
      const f = this.furniture(id);
      for (const p of [...f.lamps, ...f.twins]) box(p.x, p.z, 0, 0.17, 0.17);
      for (const p of f.signs) box(p.x, p.z, 0, 0.06, 0.06);
      for (const q of sheltersOn(this.net, id)) box(q.x, q.z, q.yaw, 0.85, 3.5);
    }
    for (const id of nodes) for (const a of this.crossings.get(id) ?? []) if (a.pole) box(a.pole.x, a.pole.z, 0, 0.09, 0.09);
    for (const p of this.signPosts) box(p.x, p.z, 0, 0.07, 0.07);
    if (this.cells.size > 20_000) this.cells.delete(this.cells.keys().next().value!);
    this.cells.set(key, out);
    return out;
  }

  /** Prepare the cells around a point, so that nothing has to be worked out during a race. */
  warm(x: number, z: number) {
    this.near(x, z);
  }

  /** Keep a car out of everything solid beside the road. Returns the same state object when nothing is touched. */
  collide(s: VehicleState, params: VehicleParams, dt: number): { state: VehicleState; impact: number } {
    let out = s;
    let impact = 0;
    const hit = (nx: number, nz: number, depth: number) => {
      const vn = out.vx * nx + out.vz * nz;
      out = { ...out, x: out.x + nx * depth, z: out.z + nz * depth };
      if (vn >= 0) return;
      impact = Math.max(impact, -vn);
      // A small bounce, and the scrape takes a little speed along the surface too.
      const rub = 1 - 0.1 * Math.min(1, -vn / 6);
      const tx = out.vx - vn * nx;
      const tz = out.vz - vn * nz;
      out = { ...out, vx: tx * rub - 0.25 * vn * nx, vz: tz * rub - 0.25 * vn * nz };
    };
    for (const b of this.near(s.x, s.z)) {
      const h = touch(out, b, dt);
      if (h) hit(h.nx, h.nz, h.depth);
    }
    const edge = this.beyondRailing(out);
    if (edge) hit(edge.nx, edge.nz, edge.depth);
    return impact > 0 ? { state: applyImpact(out, impact, params), impact } : { state: out, impact };
  }

  /** How far the furthest corner of the car is past the railing, and the way back. */
  private beyondRailing(s: VehicleState) {
    const here = nearestEdge(this.net, s.x, s.z);
    if (here.edge < 0 || here.clearance < RAILING - REACH) return null;
    const sin = Math.sin(s.heading);
    const cos = Math.cos(s.heading);
    let depth = 0;
    let out: { nx: number; nz: number; depth: number } | null = null;
    for (const [l, w] of [[HL, HW], [HL, -HW], [-HL, HW], [-HL, -HW]] as const) {
      const x = s.x + sin * l + cos * w;
      const z = s.z + cos * l - sin * w;
      const n = nearestEdge(this.net, x, z);
      if (n.edge < 0 || n.clearance - RAILING <= depth || this.inOpen(x, z)) continue;
      const at = segment(this.net, this.net.edges[n.edge]!, x, z);
      depth = n.clearance - RAILING;
      out = { nx: (at.x - x) / at.d, nz: (at.z - z) / at.d, depth };
    }
    return out;
  }
}

/** Nearest point of a road's centre line, and its distance. */
function segment(net: RoadNetwork, e: RoadEdge, x: number, z: number) {
  const a = net.nodes[e.a]!;
  const b = net.nodes[e.b]!;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const L = dx * dx + dz * dz;
  const t = L > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L)) : 0;
  const px = a.x + dx * t;
  const pz = a.z + dz * t;
  return { x: px, z: pz, d: Math.hypot(x - px, z - pz) };
}

/** Car rectangle against an upright rectangle: the way out, or null when they do not touch. */
function touch(s: VehicleState, b: Solid, dt: number): { nx: number; nz: number; depth: number } | null {
  const dx = s.x - b.x;
  const dz = s.z - b.z;
  const far = REACH + Math.hypot(b.hl, b.hw);
  if (dx * dx + dz * dz > far * far) return null;
  const cs = Math.sin(s.heading);
  const cc = Math.cos(s.heading);
  let least = Infinity;
  let out: { nx: number; nz: number; depth: number } | null = null;
  const axis = (ax: number, az: number) => {
    const dist = dx * ax + dz * az;
    const v = s.vx * ax + s.vz * az;
    // The side the car came from: a fast car's centre may already be past a thin divider.
    const side = dist - v * dt < 0 ? -1 : 1;
    const span = HL * Math.abs(cs * ax + cc * az) + HW * Math.abs(cc * ax - cs * az) + b.hl * Math.abs(b.sin * ax + b.cos * az) + b.hw * Math.abs(b.cos * ax - b.sin * az);
    if (Math.abs(dist) >= span) return false;
    const depth = span - dist * side;
    const before = depth - Math.max(0, -v * side) * dt;
    if (before < least) (least = before), (out = { nx: ax * side, nz: az * side, depth });
    return true;
  };
  for (const [ax, az] of [[b.sin, b.cos], [b.cos, -b.sin], [cs, cc], [cc, -cs]] as const) if (!axis(ax, az)) return null;
  // Pieces of one divider meet end to end: a car sliding along it must never catch on a joint, and one that clips the
  // end is turned aside.
  if (b.line) {
    least = GLANCE;
    axis(b.cos, -b.sin);
  }
  return out;
}

/* ---------------- driving on the wrong side ---------------- */

export const WRONG_SIDE = {
  /** Slower than this is manoeuvring, m/s. */
  minSpeed: 4,
  /** Time allowed for overtaking, ms. */
  graceMs: 5_000,
  /** Staying there costs another penalty this often, ms. */
  repeatMs: 10_000,
  /** The driver is warned after this long, and sees the penalty for `noticeMs`. */
  warnMs: 1_000,
  noticeMs: 3_000,
} as const;

/** Is the car driving in the lanes of oncoming traffic? Junctions do not count. */
export function onWrongSide(net: RoadNetwork, s: VehicleState): boolean {
  const v = Math.hypot(s.vx, s.vz);
  if (v < WRONG_SIDE.minSpeed || forwardSpeed(s) < 0) return false;
  const n = nearestEdge(net, s.x, s.z, 40);
  const e = net.edges[n.edge];
  if (!e || n.clearance > 0) return false;
  const a = net.nodes[e.a]!;
  const b = net.nodes[e.b]!;
  if (n.t * e.length < Math.min(a.radius, e.length * 0.45) || (1 - n.t) * e.length < Math.min(b.radius, e.length * 0.45)) return false;
  const fx = (b.x - a.x) / e.length;
  const fz = (b.z - a.z) / e.length;
  const along = (s.vx * fx + s.vz * fz) / v;
  if (Math.abs(along) < 0.7) return false;
  if (e.oneway) return along < 0;
  const left = (s.x - a.x) * -fz + (s.z - a.z) * fx;
  return left * Math.sign(along) < -0.6;
}

/** Counts time on the wrong side; `step` returns true each time a penalty is due. */
export class WrongSideTimer {
  ms = 0;
  private next: number = WRONG_SIDE.graceMs;
  private since = Infinity;
  /** For the driver: seconds left before a penalty, 0 just after one, null while on the right side. */
  get warning(): number | null {
    if (this.since < WRONG_SIDE.noticeMs) return 0;
    return this.ms > WRONG_SIDE.warnMs ? Math.max(1, Math.ceil((this.next - this.ms) / 1000)) : null;
  }
  step(wrong: boolean, dtMs: number): boolean {
    this.since += dtMs;
    if (!wrong) {
      // Brief touches of the right side do not wipe the count, a real return does.
      this.ms = Math.max(0, this.ms - dtMs * 3);
      if (this.ms === 0) this.next = WRONG_SIDE.graceMs;
      return false;
    }
    this.ms += dtMs;
    if (this.ms < this.next) return false;
    this.next = this.ms + WRONG_SIDE.repeatMs;
    this.since = 0;
    return true;
  }
}
