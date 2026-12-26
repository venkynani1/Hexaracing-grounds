import { describe, expect, it } from 'vitest';
import {
  ENGINE,
  NEUTRAL_INPUT,
  VEHICLES,
  applyBuffs,
  driveEnv,
  engineRpm,
  forwardSpeed,
  fromNet,
  initialVehicleState,
  stepVehicle,
  tune,
  type NetCar,
  type VehicleInput,
  type VehicleParams,
  type VehicleState,
} from '../src';

const DT = 0.05;
const dry = driveEnv(true, false);
const wet = driveEnv(true, true);
const cars = Object.values(VEHICLES);
const rolling = (kmh: number): VehicleState => ({ ...initialVehicleState(0, 0, 0), vz: kmh / 3.6, gear: 4 });
const step = (s: VehicleState, i: Partial<VehicleInput>, p: VehicleParams, env = dry) => stepVehicle(s, { ...NEUTRAL_INPUT, ...i }, p, env, DT);
const slideAngle = (s: VehicleState) => Math.abs(Math.atan2(s.vx * Math.cos(s.heading) - s.vz * Math.sin(s.heading), forwardSpeed(s)));

function stop(p: VehicleParams, env = dry) {
  let s = rolling(100);
  let abs = 0;
  for (let i = 0; i < 400 && forwardSpeed(s) > 0.05; i++) {
    s = step(s, { brake: 1 }, p, env);
    if (s.aid === 'ABS') abs++;
  }
  return { metres: s.z, abs };
}
/** Hold a steering input at a steady speed, then report the sideways acceleration. */
function corner(p: VehicleParams, steer: number, kmh: number, env = dry, extra: Partial<VehicleInput> = {}) {
  let s = rolling(kmh);
  const v = kmh / 3.6;
  let worst = 0;
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    s = step(s, { steer, throttle: Math.hypot(s.vx, s.vz) < v ? 0.5 : 0, ...extra }, p, env);
    worst = Math.max(worst, slideAngle(s));
    if (i >= 60) sum += Math.abs(s.yaw! * Math.hypot(s.vx, s.vz)) / 40;
  }
  return { g: sum / 9.81, worst };
}

describe('real-world figures (docs/PHYSICS.md)', () => {
  it.each(cars)('$name stops from 100 km/h like a car on good summer tyres, with ABS working', (p) => {
    const d = stop(p);
    const w = stop(p, wet);
    // Published test: 32.6–38.9 m dry; wet 80–0 km/h of 27.4–43.6 m is 43–68 m from 100 km/h.
    expect(d.metres).toBeGreaterThan(32);
    expect(d.metres).toBeLessThan(36);
    expect(w.metres).toBeGreaterThan(42);
    expect(w.metres).toBeLessThan(48);
    expect(d.abs).toBeGreaterThan(20);
  });
  it.each(cars)('$name reaches 100 km/h in 5 to 6 s through the gears and stops pulling at its top speed', (p) => {
    let s = initialVehicleState(0, 0, 0);
    let t100 = 0;
    const gears: number[] = [];
    for (let i = 0; i < 800; i++) {
      s = step(s, { throttle: 1 }, p);
      if (!t100 && forwardSpeed(s) >= 100 / 3.6) t100 = (i + 1) * DT;
      if (gears[gears.length - 1] !== s.gear) gears.push(s.gear!);
      expect(engineRpm(forwardSpeed(s), s.gear!, 1)).toBeLessThanOrEqual(ENGINE.redline);
    }
    expect(t100).toBeGreaterThan(5);
    expect(t100).toBeLessThan(6.1);
    expect(gears.slice(0, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(forwardSpeed(s) * 3.6).toBeCloseTo(139, -1);
  });
  it.each(cars)('$name corners at 0.75 to 1 g dry and clearly less in the wet', (p) => {
    const d = corner(p, 1, 80).g;
    expect(d).toBeGreaterThan(0.75);
    expect(d).toBeLessThan(1);
    expect(corner(p, 1, 80, wet).g).toBeLessThan(d * 0.88);
  });
});

describe('gearbox', () => {
  it('settles in one gear at a steady speed and uses all six', () => {
    const seen = new Set<number>();
    for (let kmh = 5; kmh <= 135; kmh += 5) {
      let s = rolling(kmh);
      let changes = 0;
      for (let i = 0; i < 200; i++) {
        const g = s.gear;
        s = step(s, { throttle: forwardSpeed(s) < kmh / 3.6 ? 0.4 : 0.1 }, cars[0]!);
        if (i > 40 && s.gear !== g) changes++;
      }
      seen.add(s.gear!);
      expect(changes, `${kmh} km/h`).toBeLessThanOrEqual(2);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('does not hunt when an on/off pedal holds a speed', () => {
    for (const kmh of [25, 45, 65, 90, 120]) {
      let s = rolling(kmh);
      let changes = 0;
      for (let i = 0; i < 400; i++) {
        const g = s.gear;
        s = step(s, { throttle: forwardSpeed(s) < kmh / 3.6 ? 1 : 0 }, cars[0]!);
        if (i > 40 && s.gear !== g) changes++;
      }
      expect(changes, `${kmh} km/h`).toBeLessThanOrEqual(1);
    }
  });
  it('drops gears when the driver floors it, and does not pull during the change', () => {
    let s: VehicleState = { ...rolling(70), gear: 6 };
    s = step(s, { throttle: 1 }, cars[0]!);
    expect(s.gear).toBeLessThan(5);
    const v = forwardSpeed(s);
    s = step(s, { throttle: 1 }, cars[0]!);
    expect(forwardSpeed(s)).toBeLessThanOrEqual(v);
    for (let i = 0; i < 5; i++) s = step(s, { throttle: 1 }, cars[0]!);
    expect(forwardSpeed(s)).toBeGreaterThan(v);
  });
  it('an engine tune or the Sprint mode is never slower, wet or dry, in any car', () => {
    for (const p of cars)
      for (const env of [dry, wet]) {
        let a = initialVehicleState(0, 0, 0);
        let b = a;
        let c = a;
        for (let i = 1; i <= 200; i++) {
          a = step(a, { throttle: 1 }, p, env);
          b = step(b, { throttle: 1 }, applyBuffs(p, ['engine_tune']), env);
          c = step(c, { throttle: 1 }, tune(p, 'Sprint'), env);
          expect(b.z).toBeGreaterThanOrEqual(a.z);
          expect(c.z).toBeGreaterThanOrEqual(a.z);
        }
        expect(b.z - a.z, p.name).toBeGreaterThan(5);
      }
  });
});

describe('tyres', () => {
  it('half steering turns half as hard, at every speed', () => {
    for (const p of cars)
      for (const kmh of [40, 60, 100]) {
        const ratio = corner(p, 0.5, kmh).g / corner(p, 1, kmh).g;
        expect(ratio, `${p.name} ${kmh} km/h`).toBeGreaterThan(0.44);
        expect(ratio, `${p.name} ${kmh} km/h`).toBeLessThan(0.6);
      }
  });
  it('left and right are mirror images', () => {
    let l = rolling(70);
    let r = rolling(70);
    for (let i = 0; i < 60; i++) {
      const i1 = { throttle: 0.6, brake: i > 40 ? 0.5 : 0, handbrake: i > 20 && i < 30 };
      l = step(l, { ...i1, steer: -0.8 }, cars[1]!);
      r = step(r, { ...i1, steer: 0.8 }, cars[1]!);
    }
    expect(l.x).toBeCloseTo(-r.x, 9);
    expect(l.heading).toBeCloseTo(-r.heading, 9);
  });
  it('braking takes grip away from turning', () => {
    for (const p of cars) {
      let coast = rolling(90);
      let braking = rolling(90);
      for (let i = 0; i < 10; i++) {
        coast = step(coast, { steer: 1 }, p);
        braking = step(braking, { steer: 1, brake: 1 }, p);
      }
      expect(braking.heading).toBeLessThan(coast.heading);
    }
  });
  it('no car spins on throttle, brake or a full swerve, wet or dry; the handbrake still slides it', () => {
    for (const p of cars)
      for (const env of [dry, wet])
        for (const extra of [{ throttle: 1 }, { throttle: 0 }, { throttle: 0, brake: 0.4 }]) {
          let s = rolling(90);
          for (let i = 0; i < 80 && forwardSpeed(s) > 5; i++) {
            s = step(s, { steer: i < 25 ? 1 : -1, ...extra }, p, env);
            expect(slideAngle(s), `${p.name} ${JSON.stringify(extra)}`).toBeLessThan(0.45);
          }
        }
    let s = rolling(70);
    for (let i = 0; i < 16; i++) s = step(s, { steer: 1, handbrake: true }, cars[0]!);
    expect(slideAngle(s)).toBeGreaterThan(0.5);
  });
  it('each car has its own character', () => {
    const turnIn = (p: VehicleParams) => {
      let s = rolling(80);
      for (let i = 0; i < 4; i++) s = step(s, { steer: 0.8 }, p);
      return s.yaw!;
    };
    expect(turnIn(VEHICLES.phantom_x)).toBeGreaterThan(turnIn(VEHICLES.vortex_gt));
    expect(turnIn(VEHICLES.vortex_gt)).toBeGreaterThan(turnIn(VEHICLES.titan_xr));
    const tail = (p: VehicleParams) => corner(p, 1, 80, wet, { throttle: 0.9 }).worst;
    expect(tail(VEHICLES.thunder_rs)).toBeGreaterThan(tail(VEHICLES.titan_xr));
  });
  it('comes to a complete rest and stays there', () => {
    for (const p of cars) {
      let s = rolling(50);
      for (let i = 0; i < 400; i++) s = step(s, { steer: 0.5, brake: forwardSpeed(s) > 0.3 ? 1 : 0 }, p);
      const at = { ...s };
      for (let i = 0; i < 40; i++) s = step(s, { steer: 1 }, p);
      expect([s.x, s.z, s.heading, s.vx, s.vz]).toEqual([at.x, at.z, at.heading, 0, 0]);
    }
  });
});

it('gear and turning speed survive the trip to the phone', () => {
  const net = { x: 1, z: 2, h: 0.5, vx: 3, vz: 4, f: 50, hp: 90, tr: 80, ni: 70, dy: [0.25, 3, 0.1] } as unknown as NetCar;
  expect(fromNet(net)).toMatchObject({ yaw: 0.25, gear: 3, shift: 0.1 });
});
