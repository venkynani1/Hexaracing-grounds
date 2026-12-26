import { NullEngine, Scene } from '@babylonjs/core';
import { TRAFFIC_TYPES } from '@redline/shared';
import { describe, expect, it } from 'vitest';
import { engineRpm, pickGear } from '../src/game/audio/DriveAudio';
import { autoParts, busParts, carParts, lorryParts, motorcycleParts, type Part } from '../src/game/render/bodies';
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
  const grey: [number, number, number] = [0.5, 0.5, 0.5];
  const cases: [string, () => Part[], { length: number; width: number }, [number, number]][] = [
    ['sedan', () => carParts(scene, 'sedan', grey), TRAFFIC_TYPES.car, [1.4, 1.6]],
    ['hatchback', () => carParts(scene, 'hatch', grey), TRAFFIC_TYPES.car, [1.4, 1.65]],
    ['people-carrier', () => carParts(scene, 'carrier', grey), TRAFFIC_TYPES.car, [1.65, 1.85]],
    ['lorry', () => lorryParts(scene), TRAFFIC_TYPES.truck, [2.5, 3.2]],
    ['bus', () => busParts(scene), TRAFFIC_TYPES.bus, [2.9, 3.3]],
    ['auto-rickshaw', () => autoParts(scene), TRAFFIC_TYPES.auto, [1.6, 1.9]],
    ['motorcycle', () => motorcycleParts(scene, grey, grey), TRAFFIC_TYPES.motorcycle, [1.5, 1.9]],
  ];
  it('stays light enough for phones', () => {
    const tris = Object.fromEntries(cases.map(([n, make]) => [n, make().reduce((s, p) => s + p.mesh.getTotalIndices() / 3, 0)]));
    for (const [name, t] of Object.entries(tris)) expect(t, name).toBeLessThan(3000);
  });
  it.each(cases)('%s: real height, on the ground, inside its collision footprint', (_n, make, size, [lo, hi]) => {
    const e = extent(make());
    expect(Math.abs(e.bottom)).toBeLessThan(0.02);
    expect(e.h).toBeGreaterThan(lo);
    expect(e.h).toBeLessThan(hi);
    // Door mirrors may stick out by up to a hand's width each side; nothing else does.
    expect(e.w).toBeLessThan(size.width + 0.3);
    expect(e.l).toBeLessThan(size.length + 0.12);
    expect(e.l).toBeGreaterThan(size.length * 0.88);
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
