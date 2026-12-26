import { describe, expect, it } from 'vitest';
import { VEHICLE_CODES } from '@redline/shared';
import { ENGINE_VOICES, Passing, passingLevel } from '../src/game/audio/voices';
import { FilmCrew, SHOTS } from '../src/game/render/cinema';
import { modelledSteer, wheelAngle } from '../src/game/render/vehicles';
import { Replay, REPLAY_SECONDS } from '../src/game/render/replay';

describe('engine and traffic sound', () => {
  it('gives every car a voice of its own', () => {
    const voices = VEHICLE_CODES.map((c) => ENGINE_VOICES[c]);
    expect(new Set(voices.map((v) => JSON.stringify(v.orders))).size).toBe(VEHICLE_CODES.length);
    for (const v of voices) expect(v.orders[0]).toBe(0);
    // only the turbocharged one whistles, only the supercharged one whines
    expect(voices.filter((v) => v.turbo > 0)).toHaveLength(1);
    expect(voices.filter((v) => v.whine > 0)).toHaveLength(1);
  });

  it('hears an oncoming car rise, pass on the right side and fall', () => {
    const p = new Passing();
    const heard = [];
    for (let i = 0; i <= 60; i++) heard.push(p.hear([{ id: 7, type: 0, x: 4, z: 40 - i * 1.5 }], { x: 0, z: 0, heading: 0 }, 0.05)[0]);
    const seen = heard.filter((h) => !!h);
    expect(seen[0]!.doppler).toBeGreaterThan(1.05); // 30 m/s closing: up 9 %
    expect(seen.at(-1)!.doppler).toBeLessThan(0.95);
    expect(seen.every((h) => h!.pan > 0)).toBe(true);
    const loudest = seen.reduce((a, b) => (passingLevel(b!.distance) > passingLevel(a!.distance) ? b : a))!;
    expect(loudest.distance).toBeLessThan(4.2);
  });

  it('follows the nearest vehicles only, and forgets those out of earshot', () => {
    const p = new Passing();
    const cars = [5, 12, 20, 30, 44, 80].map((z, id) => ({ id, type: 0, x: 0, z }));
    p.hear(cars, { x: 0, z: 0, heading: 0 }, 0.05);
    expect(p.hear(cars, { x: 0, z: 0, heading: 0 }, 0.05).map((h) => h.id)).toEqual([0, 1, 2]);
    expect(p.hear(cars, { x: 0, z: 500, heading: 0 }, 0.05)).toEqual([]);
    expect(passingLevel(3)).toBe(1);
    expect(passingLevel(45)).toBe(0);
  });
});

describe('film crew', () => {
  it('uses every shot, keeps the car in reach and never films from below the road', () => {
    const crew = new FilmCrew();
    const kinds = new Set<string>();
    for (let t = 0; t < 60; t += 0.05) {
      const car = { x: 0, z: t * 20, heading: 0, speed: 20 };
      const s = crew.update(car, 0.05, (side, ahead) => ({ x: side * 9, z: car.z + ahead }));
      kinds.add(crew.kind);
      expect(s.y).toBeGreaterThan(0.4);
      expect(s.fov).toBeGreaterThan(0.05);
      expect(Math.hypot(s.x - car.x, s.z - car.z)).toBeLessThan(95);
      if (crew.kind === 'kerb') expect(Math.abs(s.x)).toBe(9);
    }
    expect(kinds.size).toBe(SHOTS.length);
  });

  it('lets a vehicle pass through the shot, but cuts when one stays in the way', () => {
    const crew = new FilmCrew();
    const car = { x: 0, z: 0, heading: 0, speed: 0 };
    const step = (n: number, blind: boolean) => {
      for (let i = 0; i < n; i++) crew.see(blind), crew.update(car, 0.05, () => ({ x: 9, z: 9 }));
      return crew.kind;
    };
    const first = step(2, false);
    expect(step(8, true)).toBe(first);
    expect(step(1, false)).toBe(first);
    expect(step(16, true)).not.toBe(first);
  });
});

describe('replay', () => {
  it('keeps the last seconds, plays them back smoothly and ends', () => {
    const r = new Replay();
    for (let i = 0; i <= 400; i++) {
      const t = i * 0.05;
      r.record(t, { x: 0, z: t * 10, heading: 0 }, [], [{ id: 1, type: 0, x: 3, z: -t * 5, heading: Math.PI }]);
    }
    expect(r.seconds).toBeGreaterThan(REPLAY_SECONDS - 0.3);
    expect(r.seconds).toBeLessThanOrEqual(REPLAY_SECONDS);
    const a = r.sample(1)!;
    const b = r.sample(1.03)!;
    expect(b.me.z - a.me.z).toBeCloseTo(0.3, 3);
    expect(b.traffic[0]!.z - a.traffic[0]!.z).toBeCloseTo(-0.15, 3);
    expect(r.sample(r.seconds)).toBeNull();
  });

  it('cuts at a reset instead of sliding the car across the map', () => {
    const r = new Replay();
    r.record(0, { x: 0, z: 0, heading: 0 }, [], []);
    r.record(0.2, { x: 300, z: 0, heading: 0 }, [], []);
    r.record(0.4, { x: 301, z: 0, heading: 0 }, [], []);
    expect(r.sample(0.1)!.me.x).toBe(0);
    expect(r.sample(0.21)!.me.x).toBeGreaterThanOrEqual(300);
  });
});

describe('wheels', () => {
  /** a tyre 0.28 m wide and 0.77 m across, turned by `a` as the source model's front wheels are */
  const tyre = (a: number) => {
    const out = [];
    for (let i = 0; i < 40; i++)
      for (const x of [-0.14, 0.14]) {
        const z = Math.cos((i / 40) * Math.PI * 2) * 0.385;
        out.push({ x: x * Math.cos(a) + z * Math.sin(a), z: z * Math.cos(a) - x * Math.sin(a) });
      }
    return out;
  };
  it('finds how far a modelled wheel is turned, so it can be set straight', () => {
    for (const a of [-0.43, -0.1, 0, 0.2, 0.43]) expect(Math.abs(modelledSteer(tyre(a)))).toBeCloseTo(Math.abs(a), 2);
    // turning back by the answer gives a straight wheel
    const a = modelledSteer(tyre(0.43));
    const x = tyre(0.43).map((p) => p.x * Math.cos(a) - p.z * Math.sin(a));
    expect(Math.max(...x) - Math.min(...x)).toBeCloseTo(0.28, 2);
  });
  it('turns the front wheels fully when parking and only a few degrees at speed', () => {
    expect(wheelAngle(1, 0)).toBeCloseTo(0.55);
    expect(wheelAngle(-1, 0)).toBeCloseTo(-0.55);
    expect((wheelAngle(1, 28) * 180) / Math.PI).toBeLessThan(6);
    expect(wheelAngle(0, 28)).toBe(0);
  });
});
