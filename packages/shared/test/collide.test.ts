import { describe, expect, it } from 'vitest';
import { CAR_BOX, initialVehicleState, NEUTRAL_INPUT, driveEnv, resolveTraffic, stepVehicle, TRAFFIC_TYPES, VEHICLES, type TrafficBody, type TrafficType, type VehicleState } from '../src';

const p = VEHICLES.vortex_gt;
const DT = 0.05;
const bus = (over: Partial<TrafficBody> = {}): TrafficBody => ({ x: 0, z: 0, heading: 0, speed: 0, type: 'bus', ...over });
const car = (over: Partial<VehicleState>): VehicleState => ({ ...initialVehicleState(0, 0, 0), ...over });

describe('squad car against traffic: real vehicle outlines', () => {
  it('cannot enter the front or back of any vehicle', () => {
    for (const type of Object.keys(TRAFFIC_TYPES) as TrafficType[]) {
      const touch = (TRAFFIC_TYPES[type].length + CAR_BOX.length) / 2;
      const s = car({ z: -touch + 0.4, vz: 10 });
      const r = resolveTraffic(s, bus({ type }), p, DT);
      expect(r.state.z, type).toBeCloseTo(-touch, 5);
      expect(r.state.vz, type).toBeLessThan(0);
      expect(r.impact, type).toBeCloseTo(10, 5);
      const clear = car({ z: -touch - 0.05, vz: 10 });
      expect(resolveTraffic(clear, bus({ type }), p, DT).state).toBe(clear);
    }
  });

  it('can drive past a bus in the next lane, and scrapes when it does not leave room', () => {
    const past = car({ x: 3.5, vz: 25 });
    expect(resolveTraffic(past, bus(), p, DT).state).toBe(past);
    const tight = car({ x: 2.0, vz: 25, vx: -1 });
    const r = resolveTraffic(tight, bus(), p, DT);
    expect(r.state.x).toBeCloseTo((2.5 + 1.9) / 2, 5);
    expect(r.state.vz).toBe(25); // along the side: no braking wall
  });

  it('stops a fast head-on hit instead of squirting the car out sideways', () => {
    const s = car({ x: 0.3, z: -5.5, vz: 44 });
    const r = resolveTraffic(s, bus({ heading: Math.PI, speed: 15 }), p, DT);
    expect(r.state.x).toBeCloseTo(0.3, 5);
    expect(r.state.vz).toBeLessThan(0);
  });

  it('follows the direction the vehicle points', () => {
    const s = car({ x: 5, vz: 0 });
    expect(resolveTraffic(s, bus(), p, DT).state).toBe(s);
    expect(resolveTraffic(s, bus({ heading: Math.PI / 2 }), p, DT).state).not.toBe(s);
  });
});

describe('steering', () => {
  const yawAt = (steer: number, kmh: number) => {
    const s = car({ vz: kmh / 3.6 });
    return stepVehicle(s, { ...NEUTRAL_INPUT, steer }, p, driveEnv(false, true), DT).heading / DT;
  };
  it('half lock turns half as hard at every speed', () => {
    for (const kmh of [20, 60, 100, 150]) expect(yawAt(0.5, kmh) / yawAt(1, kmh), `${kmh} km/h`).toBeCloseTo(0.5, 5);
  });
  it('full lock is still held by the tyres at speed', () => {
    expect(yawAt(1, 100)).toBeLessThan(yawAt(1, 40));
  });
});
