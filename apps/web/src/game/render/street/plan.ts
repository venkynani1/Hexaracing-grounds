/**
 * What belongs where on a Chennai street: the character of each area, which side of a building faces the road, and
 * where bus shelters stand. Pure functions of the map, so every phone builds the same street.
 */
import { busStopAt, nearestEdge, type AreaIndex, type Building, type RoadNetwork } from '@redline/shared';
import type { ShopKind } from './atlas';

export interface District {
  id: 'old' | 'market' | 'coast' | 'residential' | 'it' | 'outskirts';
  /** share of low buildings with shops at street level, and of those shops that are open */
  shops: number;
  open: number;
  /** share of old buildings: stained, wooden shutters, sheet-metal extensions */
  old: number;
  stalls: number;
  bikes: number;
  /** overhead lines on poles; the IT corridor's are underground */
  poles: boolean;
  people: number;
  hoardings: number;
  /** broken road surface */
  wear: number;
  walls: string[];
  trades: ShopKind[];
}

const base = { shops: 0.62, open: 0.7, old: 0.3, stalls: 0.4, bikes: 0.6, poles: true, people: 0.6, hoardings: 0.12, wear: 0.5 };
export const DISTRICTS: Record<District['id'], District> = {
  old: { ...base, id: 'old', shops: 0.85, open: 0.75, old: 0.7, stalls: 0.6, bikes: 0.85, people: 1, hoardings: 0.1, wear: 0.8, walls: ['#d9b36a', '#c98f6b', '#9fbfae', '#e4dcc4', '#c7a9a0', '#a9bcc9', '#d8c98f'], trades: ['general', 'cloth', 'work', 'food', 'office', 'medical'] },
  market: { ...base, id: 'market', shops: 0.95, open: 0.85, old: 0.6, stalls: 0.9, bikes: 1, people: 1.3, hoardings: 0.2, wear: 0.7, walls: ['#d8a65a', '#c77f63', '#8fb7ad', '#e2d6b4', '#b9849a', '#8ea9c4'], trades: ['cloth', 'general', 'phone', 'food', 'general', 'cloth'] },
  coast: { ...base, id: 'coast', shops: 0.5, open: 0.75, old: 0.4, stalls: 0.65, bikes: 0.5, people: 0.8, hoardings: 0.05, wear: 0.5, walls: ['#f0ead8', '#9cc9cf', '#f1d9a8', '#cfe0dc', '#e9b9a0', '#ffffff'], trades: ['coast', 'food', 'coast', 'general'] },
  residential: { ...base, id: 'residential', shops: 0.5, old: 0.25, walls: ['#efe0bd', '#e7c1a4', '#bcd6bf', '#d8d2ea', '#f3efe2', '#e8d07f', '#c3dbe6'], trades: ['general', 'medical', 'food', 'cloth', 'office', 'work'] },
  it: { ...base, id: 'it', shops: 0.55, open: 0.8, old: 0.08, stalls: 0.45, bikes: 0.75, poles: false, people: 0.7, hoardings: 0.3, wear: 0.25, walls: ['#eeeae0', '#dfe3e4', '#e9d9bd', '#c9d3d8', '#f4f2ec'], trades: ['food', 'phone', 'office', 'medical', 'food'] },
  outskirts: { ...base, id: 'outskirts', shops: 0.4, open: 0.55, old: 0.5, stalls: 0.45, bikes: 0.4, people: 0.35, hoardings: 0.15, wear: 1, walls: ['#7fc4bd', '#f0c65e', '#dfa3ae', '#a9c99a', '#f2ecdc', '#c3b1d2'], trades: ['work', 'general', 'food', 'general'] },
};

const NAMED: [District['id'], string][] = [
  ['market', 'Sowcarpet|Parrys Corner|George Town|Evening Bazaar|Park Town|Periamet|T\\. ?Nagar|Theagaraya'],
  ['old', 'Triplicane|Mylapore|Royapettah|Chintadripet|Vepery|Choolai|Pulianthope|Vallalar|Saidapet|Mandaveli|Alandur|Government Estate|Chepauk|Island'],
  ['coast', 'Santhome|Besant|Foreshore|Mattankuppam|MRC|Kottivakkam|Palavakkam|Neelankarai|Injambakkam|Panaiyur|Akkarai|Kanathur|Muttukaadu|Lock Nagar|Mahabalipuram'],
  ['it', 'Taramani|Perungudi|Kandanchavadi|Thoraipakkam|Karapakkam|Metukuppam|Okkiyampet|Sholinganallur|Semmancheri|Navalur|Siruseri|Guindy|Jeppiar|TNHB$'],
  ['outskirts', 'Kelambakkam|Padur|Kazhipattur|Thazhambur|Pallikaranai|Perumbakkam|Jalladiampet|Vandalur|Medavakkam'],
];
const RULES = NAMED.map(([id, names]) => [id, new RegExp(names)] as const);

export function districtAt(areas: AreaIndex | undefined, x: number, z: number): District {
  const a = areas?.at(x, z);
  if (!a) return DISTRICTS[z < 6000 ? 'outskirts' : 'residential'];
  for (const [id, re] of RULES) if (re.test(a.name)) return DISTRICTS[id];
  return DISTRICTS[a.kind === 'village' || a.kind === 'hamlet' ? 'outskirts' : 'residential'];
}

export interface Frontage {
  /** middle of the street wall, and the direction it faces */
  x: number;
  z: number;
  yaw: number;
  width: number;
  edge: number;
  /** clear ground between the footpath and the wall, m */
  apron: number;
}

/** The wall that faces the road, for buildings standing on a roadside plot; null for those further back. */
export function frontageOf(net: RoadNetwork, b: Building): Frontage | null {
  const rot = b.rot ?? 0;
  let best: Frontage | null = null;
  let least = 1.2;
  for (const s of [1, -1]) {
    const nx = Math.cos(rot) * s;
    const nz = -Math.sin(rot) * s;
    const [fx, fz] = [b.x + (nx * b.w) / 2, b.z + (nz * b.w) / 2];
    // plots start 9 m behind the kerb line, so 9 m out is the edge of the carriageway
    const n = nearestEdge(net, fx + nx * 9, fz + nz * 9, 40);
    if (Math.abs(n.clearance) >= least) continue;
    least = Math.abs(n.clearance);
    best = { x: fx, z: fz, yaw: Math.atan2(nx, nz), width: b.d, edge: n.edge, apron: net.edges[n.edge]!.cls <= 4 ? 5.9 : 8.7 };
  }
  if (!best) return null;
  // Forecourts must not run into a side road.
  const [c, s] = [Math.cos(best.yaw), Math.sin(best.yaw)];
  for (const lx of [-best.width / 2, best.width / 2]) {
    const n = nearestEdge(net, best.x + lx * c + best.apron * s, best.z - lx * s + best.apron * c, 40);
    if (n.edge !== best.edge && n.clearance < 3.2) return null;
  }
  return best;
}

export interface Shelter {
  x: number;
  z: number;
  /** direction the open side faces: towards the road */
  yaw: number;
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
