import { NullEngine, Scene } from '@babylonjs/core';
import { TRAFFIC_MODELS } from '@redline/shared';
import { describe, expect, it } from 'vitest';
import { engineRpm, pickGear } from '../src/game/audio/DriveAudio';
import { modelParts, Surface, type Part } from '../src/game/render/bodies';
import { VehicleMotion } from '../src/game/render/traffic';
import { Spring } from '../src/game/render/suspension';
import { wearNoise } from '../src/game/render/weathering';

/** Overall size of a set of parts, in metres. */
function extent(parts: Part[]) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { mesh } of parts) {
    mesh.bakeCurrentTransformIntoVertices();
    const p = mesh.getVerticesData('position')!;
    for (let i = 0; i < p.length; i++) (min[i % 3] = Math.min(min[i % 3]!, p[i]!)), (max[i % 3] = Math.max(max[i % 3]!, p[i]!));
  }
  return { w: max[0]! - min[0]!, bottom: min[1]!, h: max[1]! - min[1]!, l: max[2]! - min[2]! };
}

describe('traffic bodies match what you can hit', () => {
  const scene = new Scene(new NullEngine());
  const HEIGHT: Record<string, [number, number]> = { hatch: [1.35, 1.75], sedan: [1.4, 1.65], suv: [1.55, 1.95], van: [1.75, 2.2], bike: [1.4, 1.75], scooter: [1.4, 1.75], bus: [2.5, 3.65], truck: [1.7, 3.7], auto: [1.6, 1.85] };
  const all = Object.values(TRAFFIC_MODELS).flat();
  it.each(all.map((m) => [m.key, m] as const))('%s: real height, on the ground, inside its collision outline, light enough for phones', (key, m) => {
    const parts = modelParts(scene, m);
    const e = extent(parts);
    const [lo, hi] = HEIGHT[key.split('-')[0]!]!;
    expect(Math.abs(e.bottom)).toBeLessThan(0.02);
    expect(e.h).toBeGreaterThan(lo);
    expect(e.h).toBeLessThan(hi);
    // Door mirrors may stick out by up to a hand's width each side; nothing else does.
    expect(e.w).toBeLessThan(m.width + 0.3);
    expect(e.l).toBeLessThan(m.length + 0.08);
    expect(e.l).toBeGreaterThan(m.length * 0.94);
    expect(parts.reduce((s, p) => s + p.mesh.getTotalIndices() / 3, 0)).toBeLessThan(3000);
    // Working parts: wheels that turn, some that steer, brake lights, headlights and all four indicators.
    const wheels = parts.filter((p) => p.info && p.kind !== Surface.glass);
    expect(new Set(wheels.map((p) => p.info![1])).size).toBeGreaterThanOrEqual(2);
    expect(wheels.some((p) => p.info![2] !== 0)).toBe(true);
    for (const k of [Surface.tail, Surface.headlamp]) expect(parts.some((p) => p.kind === k)).toBe(true);
    expect(parts.filter((p) => p.kind === Surface.indicator)).toHaveLength(4);
    for (const p of parts) p.mesh.dispose();
  });
});

describe('traffic shows what it is doing', () => {
  const item = (z: number, heading = 0, x = 0) => ({ id: 1, type: 0, x, z, heading });
  it('wheels roll as far as the vehicle does', () => {
    const m = new VehicleMotion(item(0), 2.6, false);
    for (let i = 1; i <= 60; i++) m.step(item(i * 0.2), 1 / 60);
    expect(m.rolled).toBeCloseTo(12, 5);
  });
  it('brake lights come on when slowing, stay on at a stop, and go off when pulling away', () => {
    const m = new VehicleMotion(item(0), 2.6, false);
    let z = 0;
    let v = 14;
    const run = (accel: number, seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) (v = Math.max(0, v + accel / 60)), (z += v / 60), m.step(item(z), 1 / 60);
    };
    run(0, 2);
    expect(m.braking).toBe(false);
    run(-4, 1);
    expect(m.braking).toBe(true);
    run(-4, 4);
    expect(v).toBe(0);
    expect(m.braking).toBe(true);
    run(1.5, 2);
    expect(m.braking).toBe(false);
  });
  it('front wheels point into a right turn, and a jump to another road is not driving', () => {
    const m = new VehicleMotion(item(0), 2.6, false);
    let x = 0;
    let z = 0;
    for (let i = 0; i < 60; i++) {
      const h = i * 0.01;
      x += Math.sin(h) * 0.1;
      z += Math.cos(h) * 0.1;
      m.step(item(z, h, x), 1 / 60);
    }
    expect(m.steer).toBeGreaterThan(0.1);
    const rolled = m.rolled;
    m.step(item(z + 400), 1 / 60);
    expect(m.rolled).toBe(rolled);
  });
});

describe('motion has weight', () => {
  it.each([1 / 60, 1 / 30, 1 / 10])('a spring overshoots once, then settles, at %f s frames', (dt) => {
    const s = new Spring(9, 0.42);
    let peak = 0;
    expect(s.step(1, dt)).toBeLessThan(0.75); // never snaps to the target
    for (let t = 0; t < 3; t += dt) peak = Math.max(peak, s.step(1, dt));
    expect(peak).toBeGreaterThan(1.03);
    expect(peak).toBeLessThan(1.4);
    expect(s.value).toBeCloseTo(1, 2);
  });
});

describe('engine sound follows the car', () => {
  it('climbs through every gear and never passes the red line', () => {
    let g = 0;
    const seen = new Set<number>();
    for (let v = 0; v <= 53; v += 0.25) {
      g = pickGear(v, g);
      seen.add(g);
      const rpm = engineRpm(v, g, 1);
      expect(rpm).toBeGreaterThanOrEqual(850);
      expect(rpm).toBeLessThanOrEqual(6936);
    }
    expect([...seen]).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('does not hunt between gears around a shift point', () => {
    const up = pickGear(8.6, 0);
    expect(up).toBe(1);
    expect(pickGear(8.2, up)).toBe(1);
    expect(pickGear(5, up)).toBe(0);
  });
});

it('wear texture tiles without a seam and is the same on every device', () => {
  const a = wearNoise();
  expect(a).toEqual(wearNoise());
  let seam = 0;
  let inside = 0;
  for (let y = 0; y < 256; y++) {
    seam += Math.abs(a[(y * 256 + 255) * 4]! - a[y * 256 * 4]!);
    inside += Math.abs(a[(y * 256 + 127) * 4]! - a[(y * 256 + 128) * 4]!);
  }
  expect(seam / 256).toBeLessThan(inside / 256 + 8);
});
