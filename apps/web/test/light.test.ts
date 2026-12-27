import { describe, expect, it } from 'vitest';
import { Color3, NullEngine, PBRMaterial, Scene, StandardMaterial } from '@babylonjs/core';
import { daylight, shower, SUNSET_END, wind } from '../src/game/render/daylight';
import { FIELD, LightField, lampLight, paintField } from '../src/game/render/nightLight';

const steps = Array.from({ length: 101 }, (_, i) => i / 100);
const sum = (c: readonly number[]) => c.reduce((a, b) => a + b, 0);

describe('daylight', () => {
  it('goes from day to night without a jump', () => {
    for (const rain of [0, 0.5, 1])
      for (let i = 1; i < steps.length; i++) {
        const [a, b] = [daylight(steps[i - 1]!, rain), daylight(steps[i]!, rain)];
        // The lamp swings from sun to moon while it gives no light.
        const light = (l: typeof a) => l.sunColor.map((c) => c * l.sunPower);
        light(a).forEach((v, k) => expect(Math.abs(v - light(b)[k]!)).toBeLessThan(0.3));
        for (const k of ['hemi', 'env', 'exposure', 'haze'] as const) expect(Math.abs(a[k] - b[k])).toBeLessThan(0.05);
        a.fog.forEach((v, k) => expect(Math.abs(v - b.fog[k]!)).toBeLessThan(0.05));
      }
    expect(daylight(SUNSET_END - 1e-6, 0).sunPower).toBeLessThan(0.02);
    expect(daylight(SUNSET_END, 0).sunPower).toBeLessThan(0.02);
  });

  it('has a warm low sun in the evening and a cool weak moon at night', () => {
    const [noon, evening, night] = [daylight(0, 0), daylight(0.4, 0), daylight(1, 0)];
    expect(-evening.sun[1]).toBeLessThan(-noon.sun[1] * 0.75);
    expect(evening.sunColor[0] / evening.sunColor[2]).toBeGreaterThan(2);
    expect(night.sunColor[2]).toBeGreaterThan(night.sunColor[0]);
    expect(night.sunPower).toBeLessThan(noon.sunPower * 0.15);
    expect(sum(night.fog)).toBeLessThan(sum(noon.fog) * 0.25);
    for (const l of [noon, evening, night]) expect(Math.hypot(...l.sun)).toBeCloseTo(1, 3);
  });

  it('rain hides the sun, and its strength and wind stay in bounds and change slowly', () => {
    expect(daylight(0, 1).sunPower).toBeLessThan(daylight(0, 0).sunPower * 0.3);
    expect(daylight(0.4, 1).sunset).toBe(0);
    for (let ms = 0; ms < 600_000; ms += 1000) {
      expect(shower(ms)).toBeGreaterThan(0.5);
      expect(shower(ms)).toBeLessThanOrEqual(1);
      expect(Math.abs(shower(ms + 1000) - shower(ms))).toBeLessThan(0.05);
      expect(Math.hypot(...wind(ms))).toBeLessThan(7);
    }
  });
});

describe('light field', () => {
  const M = FIELD.span / FIELD.size;
  const at = (px: Uint8Array, x: number, z: number) => [...px.slice((Math.floor(z / M) * FIELD.size + Math.floor(x / M)) * 4).slice(0, 4)];

  it('is brightest under a lamp, fades out, and leaves the border dark so nothing smears past the edge', () => {
    const px = new Uint8Array(FIELD.size ** 2 * 4);
    paintField(px, 0, 0, [{ x: 192, z: 192, lamp: true, color: [1, 0.7, 0.4] }, { x: 1, z: 100, lamp: true, color: [1, 1, 1] }]);
    const [under, near, far] = [at(px, 192, 192), at(px, 202, 192), at(px, 222, 192)];
    expect(under[0]).toBeGreaterThan(near[0]!);
    expect(near[0]).toBeGreaterThan(30);
    expect(far).toEqual([0, 0, 0, 0]);
    expect(under[0]).toBeGreaterThan(under[2]!);
    expect(under[3]).toBeGreaterThan(150);
    expect(near[3]).toBeLessThan(5);
    for (let i = 0; i < FIELD.size; i++) for (const [a, b] of [[0, i], [i, 0], [FIELD.size - 1, i], [i, FIELD.size - 1]]) expect(px[(b! * FIELD.size + a!) * 4]).toBe(0);
    expect(lampLight(0)).toBe(1);
  });

  it('shops light the pavement but show no lamp head', () => {
    const px = new Uint8Array(FIELD.size ** 2 * 4);
    paintField(px, 0, 0, [{ x: 192, z: 192, lamp: false, color: [1, 0.9, 0.6] }]);
    expect(at(px, 192, 192)[0]).toBeGreaterThan(60);
    expect(at(px, 192, 192)[3]).toBe(0);
  });

  it('joins every new surface once, also copies, and leaves unlit helpers alone', () => {
    const scene = new Scene(new NullEngine());
    const road = new PBRMaterial('asphalt', scene);
    const f = new LightField(scene);
    const names = (m: PBRMaterial | StandardMaterial) => (m.pluginManager as unknown as { _plugins: { name: string }[] } | undefined)?._plugins.filter((p) => p.name === 'NightLight').length ?? 0;
    f.adopt();
    const copy = road.clone('hero-copy');
    copy.albedoColor = Color3.Red();
    const glow = new StandardMaterial('traffic-beam', scene);
    const tree = new StandardMaterial('veg-rain-tree-0', scene);
    scene.onNewMaterialAddedObservable.notifyObservers(road); // models are taken out of the scene and put back
    f.adopt();
    expect([road, copy, glow, tree].map(names)).toEqual([1, 1, 0, 1]);
    // The code asked for while the plugin is being made has to be the right one for its material.
    const points = (m: PBRMaterial | StandardMaterial) => Object.keys((m.pluginManager as unknown as { _codeInjectionPoints: { fragment: object } })._codeInjectionPoints.fragment);
    expect(points(road)).toContain('CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION');
    expect(points(tree)).toContain('CUSTOM_FRAGMENT_BEFORE_FOG');
  });

  it('is repainted before the car gets near its edge', () => {
    const f = new LightField(new Scene(new NullEngine()));
    f.paint(1000, -500, []);
    expect(f.covers(1010, -490)).toBe(true);
    expect(f.covers(1040, -500)).toBe(false);
  });
});
