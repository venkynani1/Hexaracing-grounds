import { it, expect } from 'vitest';
import {
  LANDMARKS,
  scenicRoute,
  deEnds,
  nearestEdge,
  coursePolyline,
  isOnRoad,
  stationExclusions,
  ProceduralBuildings,
} from '@redline/shared';
import { chennaiMap } from '@redline/shared/map/chennai';
import { InputState } from '../src/game/input';
const m = chennaiMap();
for (const site of LANDMARKS)
  it('legal route and shared footprint at ' + site.name, () => {
    const s = scenicRoute(m, site.id)!;
    expect(s).toBeDefined();
    const pts = coursePolyline(m.net, s.des),
      start = pts.find((x) => x.d >= s.offset)!;
    expect(isOnRoad(m.net, start.x, start.z)).toBe(true);
    expect(Math.hypot(start.x - site.x, start.z - site.z)).toBeLessThan(320);
    expect(deEnds(m.net, s.des.at(-1)!).to.id).toBe(m.destination.node);
    const pb = new ProceduralBuildings(m.net, 'test-drive', stationExclusions(m));
    expect(pb.near(site.x, site.z).filter((b) => b.tone === -1)).toHaveLength(1);
    for (let x = -site.w / 2; x <= site.w / 2; x += 3)
      for (let z = -site.d / 2; z <= site.d / 2; z += 3) {
        const c = Math.cos(site.rot),
          a = Math.sin(site.rot);
        const edge = nearestEdge(m.net, site.x + x * c + z * a, site.z - x * a + z * c);
        if (edge.clearance < 0) throw Error('Overlaps road ' + edge.edge + ' by ' + -edge.clearance);
      }
  });
it('wheel input recentres and can combine with the accelerator', () => {
  const input = new InputState();
  input.wheel = 0.55;
  input.set('throttle', true);
  const first = input.sample(0.05);
  expect(first.throttle).toBeGreaterThan(0);
  expect(first.throttle).toBeLessThan(1);
  for (let i = 0; i < 6; i++) input.sample(0.05);
  expect(input.sample(0.05)).toMatchObject({ steer: 0.55, throttle: 1 });
  input.wheel = 0;
  expect(input.sample(0.12).steer).toBe(0);
  input.set('left', true);
  expect(input.sample(0.05).steer).toBeLessThan(0);
});
it('brake takes priority and requires a new press before reverse', () => {
  const input = new InputState();
  input.set('throttle', true);
  input.set('brake', true);
  expect(input.sample(0.05, 12)).toMatchObject({ brake: 1, throttle: 0 });
  expect(input.sample(0.05, 0).brake).toBe(0);
  input.set('throttle', false);
  input.set('brake', false);
  input.sample(0.05, 0);
  input.set('brake', true);
  expect(input.sample(0.05, 0).brake).toBe(1);
});
