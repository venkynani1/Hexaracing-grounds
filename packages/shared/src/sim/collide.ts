import { TRAFFIC_TYPES, type TrafficType } from './traffic';
import { modelOf, TRAFFIC_MODELS } from './trafficModels';
import { applyImpact, type VehicleParams, type VehicleState } from './vehicle';

/**
 * Squad car against a traffic vehicle, as two oriented rectangles of their real size. The server and both practice
 * modes use this one function, so an 11 m bus is 11 m long and 2.5 m wide everywhere.
 *
 * Every squad car collides with the same footprint, whatever model is drawn, so the car choice stays cosmetic here.
 */
export const CAR_BOX = { length: 4.4, width: 1.9 } as const;
const HL = CAR_BOX.length / 2;
const HW = CAR_BOX.width / 2;
const CAR_REACH = Math.hypot(HL, HW);
const MAX_REACH =
  CAR_REACH + Math.max(...[...Object.values(TRAFFIC_TYPES), ...Object.values(TRAFFIC_MODELS).flat()].map((t) => Math.hypot(t.length, t.width))) / 2;

export interface TrafficBody {
  /** Selects the exact model; without it the nominal size of the type is used. */
  id?: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  type: TrafficType;
}

/** Returns the same state object when they do not touch. `impact` is the closing speed in m/s. */
export function resolveTraffic(s: VehicleState, t: TrafficBody, params: VehicleParams, dt: number): { state: VehicleState; impact: number } {
  const dx = s.x - t.x;
  const dz = s.z - t.z;
  if (Math.abs(dx) > MAX_REACH || Math.abs(dz) > MAX_REACH) return { state: s, impact: 0 };
  const size = t.id === undefined ? TRAFFIC_TYPES[t.type] : modelOf(t.type, t.id);
  const hl = size.length / 2;
  const hw = size.width / 2;
  const cs = Math.sin(s.heading);
  const cc = Math.cos(s.heading);
  const ts = Math.sin(t.heading);
  const tc = Math.cos(t.heading);
  const rvx = s.vx - ts * t.speed;
  const rvz = s.vz - tc * t.speed;

  // Separating axes: forward and side of each rectangle.
  const axes: [number, number][] = [
    [ts, tc],
    [tc, -ts],
    [cs, cc],
    [cc, -cs],
  ];
  let best = Infinity;
  let depth = 0;
  let nx = 0;
  let nz = 0;
  for (const [ax, az] of axes) {
    const dist = dx * ax + dz * az;
    const side = dist < 0 ? -1 : 1;
    const span =
      HL * Math.abs(cs * ax + cc * az) + HW * Math.abs(cc * ax - cs * az) + hl * Math.abs(ts * ax + tc * az) + hw * Math.abs(tc * ax - ts * az);
    const overlap = span - Math.abs(dist);
    if (overlap <= 0) return { state: s, impact: 0 };
    // The face that was crossed most recently is the one that was hit. The smallest overlap alone would push a car
    // out sideways after a fast head-on hit.
    const closing = Math.max(0, -(rvx * ax + rvz * az) * side);
    const before = overlap - closing * dt;
    if (before < best) {
      best = before;
      depth = overlap;
      nx = ax * side;
      nz = az * side;
    }
  }

  const rv = rvx * nx + rvz * nz;
  let out: VehicleState = { ...s, x: s.x + nx * depth, z: s.z + nz * depth };
  if (rv >= 0) return { state: out, impact: 0 };
  out = { ...out, vx: s.vx - 1.5 * rv * nx, vz: s.vz - 1.5 * rv * nz };
  return { state: applyImpact(out, -rv, params), impact: -rv };
}
