import { nearestEdge, type RoadNetwork } from './road';
import { driveEnv, type DriveEnv } from './vehicle';
import { hash32 } from '../rng';

// Synthetic hazards on city roads, shared by prediction, renderer and authoritative sim.
// The synthetic benchmark grid remains flat for earlier calibration tests.
export function feature(net: RoadNetwork, id: number) {
  const edge = net.edges[id];
  if (!edge || net.nodes.length < 500 || edge.length < 52) return null;
  const hash = hash32(net.version + '#surface' + id);
  if (hash % 9 > 1) return null;
  const a = net.nodes[edge.a]!,
    b = net.nodes[edge.b]!;
  const angle = Math.atan2(b.x - a.x, b.z - a.z);
  const kind = hash % 9 === 0 ? 'water' : edge.cls > 2 ? 'hump' : 'patch';
  const offset = kind === 'patch' ? -net.laneWidth * 0.5 : 0;
  return {
    kind,
    angle,
    x: (a.x + b.x) / 2 + offset * Math.cos(angle),
    z: (a.z + b.z) / 2 - offset * Math.sin(angle),
    width: kind === 'patch' ? 2.5 : edge.halfWidth * 1.9,
    depth: kind === 'water' ? 22 : kind === 'patch' ? 3.4 : 3.7, // breaker: IRC:99 round top
  };
}
export function surface(net: RoadNetwork, x: number, z: number, rain: boolean): DriveEnv {
  const pos = nearestEdge(net, x, z, 100);
  const env = driveEnv(pos.clearance <= 0, rain);
  const f = feature(net, pos.edge);
  if (!f || (!rain && f.kind === 'water')) return env;
  const dx = x - f.x,
    dz = z - f.z,
    co = Math.cos(f.angle),
    si = Math.sin(f.angle);
  if (Math.abs(dx * co - dz * si) > f.width / 2 || Math.abs(dx * si + dz * co) > f.depth / 2) return env;
  if (f.kind === 'water') return { gripMul: 0.58, dragMul: 6, wet: true };
  return { ...env, dragMul: 4, bump: f.kind === 'patch' ? 0.7 : 1 };
}
