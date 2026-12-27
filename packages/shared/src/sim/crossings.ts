/**
 * Where stop lines, zebra crossings and signal poles go at signalised junctions. Worked out once for the whole map, so
 * the arms of one junction agree with each other: a big Chennai junction is several map nodes a few metres apart, and
 * painting every arm on its own laid crossings over each other and stood poles in the road. Only the poles are solid; the
 * traffic keeps its own stop positions.
 */
import { deHeading, deStop, edgesNear, type RoadNetwork } from './road';

const CROSSING = { gap: 1.2, depth: 3, stripe: 0.5, pitch: 1 } as const;

/** Links shorter than this join the two carriageways of one junction. */
const INSIDE = 15;

export interface Approach {
  node: number;
  edge: number;
  /** Stop line centre on the road's centre line, and the direction of travel. */
  x: number;
  z: number;
  heading: number;
  hx: number;
  hz: number;
  /** Lateral extent of the stop line (left positive). */
  o0: number;
  o1: number;
  /** Left edges of the zebra stripes; empty where a crossing does not fit. */
  stripes: number[];
  /** Null on the short links inside a junction: their signal is the one at the approach before them. */
  pole: { x: number; z: number } | null;
  /** False where the stop line would lie across another road. */
  line: boolean;
}

/** Distance from (x,z) to the paved edge of the nearest other road; negative = standing on it. */
export function clearance(net: RoadNetwork, x: number, z: number, own: number) {
  let best = Infinity;
  for (const id of edgesNear(net, x, z, 14)) {
    if (id === own) continue;
    const e = net.edges[id]!;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const fx = (b.x - a.x) / e.length;
    const fz = (b.z - a.z) / e.length;
    const along = (x - a.x) * fx + (z - a.z) * fz;
    if (along < 0 || along > e.length) continue;
    best = Math.min(best, Math.abs((x - a.x) * fz - (z - a.z) * fx) - e.halfWidth);
  }
  return best;
}

interface Rect {
  x: number;
  z: number;
  hx: number;
  hz: number;
  half: number;
}

/** Two crossings touch: oriented rectangles, `half` wide each way and `CROSSING.depth` deep. */
function touching(a: Rect, b: Rect) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (Math.hypot(dx, dz) > a.half + b.half + CROSSING.depth) return false;
  const d = CROSSING.depth / 2 + 0.25;
  const span = (r: Rect, ax: number, az: number) => d * Math.abs(r.hx * ax + r.hz * az) + r.half * Math.abs(-r.hz * ax + r.hx * az);
  for (const [ax, az] of [[a.hx, a.hz], [-a.hz, a.hx], [b.hx, b.hz], [-b.hz, b.hx]] as const)
    if (Math.abs(dx * ax + dz * az) >= span(a, ax, az) + span(b, ax, az)) return false;
  return true;
}

export function layoutCrossings(net: RoadNetwork): Map<number, Approach[]> {
  const out = new Map<number, Approach[]>();
  const all: Approach[] = [];
  for (const e of net.edges)
    for (const nid of [e.b, e.a]) {
      if (!net.nodes[nid]!.signal) continue;
      const de = e.b === nid ? e.id * 2 : e.oneway ? -1 : e.id * 2 + 1;
      if (de < 0) continue;
      const heading = deHeading(net, de);
      const hx = Math.sin(heading);
      const hz = Math.cos(heading);
      const from = net.nodes[e.b === nid ? e.a : e.b]!;
      const s = deStop(net, de);
      const x = from.x + hx * s;
      const z = from.z + hz * s;
      const lanes = e.lanes * net.laneWidth;
      const o0 = e.oneway ? -lanes / 2 : 0;
      const o1 = e.oneway ? lanes / 2 : lanes;
      const mid = (o0 + o1) / 2;
      all.push({ node: nid, edge: e.id, x, z, heading, hx, hz, o0, o1, stripes: [], pole: e.length < INSIDE ? null : poleSpot(net, e.id, e.halfWidth, x, z, hx, hz), line: clearance(net, x - hz * mid, z + hx * mid, e.id) > 0 });
    }

  // Long approaches first: the short links inside a junction get a crossing only if there is still room.
  all.sort((a, b) => net.edges[b.edge]!.length - net.edges[a.edge]!.length || a.edge - b.edge || a.node - b.node);
  const painted: Rect[] = [];
  for (const a of all) {
    (out.get(a.node) ?? out.set(a.node, []).get(a.node)!).push(a);
    const e = net.edges[a.edge]!;
    if (e.length - deStop(net, a.edge * 2) <= 4.5) continue;
    const mid = CROSSING.gap + CROSSING.depth / 2;
    const rect: Rect = { x: a.x + a.hx * mid, z: a.z + a.hz * mid, hx: a.hx, hz: a.hz, half: e.halfWidth - 0.4 };
    if (painted.some((p) => touching(p, rect))) continue;
    const stripes: number[] = [];
    let blocked = 0;
    for (let o = -rect.half; o < rect.half - CROSSING.stripe; o += CROSSING.pitch) {
      const c = o + CROSSING.stripe / 2;
      if (clearance(net, rect.x - a.hz * c, rect.z + a.hx * c, a.edge) > 0) stripes.push(o);
      else blocked++;
    }
    // Half a crossing looks like a mistake: paint it (nearly) whole or not at all.
    if (blocked > stripes.length * 0.25) continue;
    a.stripes = stripes;
    painted.push(rect);
  }
  return out;
}

/** Beside the stop line on the left, moved out (then to the right-hand side) until it stands clear of every road. */
function poleSpot(net: RoadNetwork, edge: number, half: number, x: number, z: number, hx: number, hz: number) {
  for (const back of [0, 3, 6])
    for (const side of [1, -1])
      for (let o = half + 0.7; o < half + 8; o += 0.8) {
        const p = { x: x - hx * back - hz * o * side, z: z - hz * back + hx * o * side };
        if (clearance(net, p.x, p.z, edge) > 0.4) return p;
      }
  return null;
}

export { CROSSING };
