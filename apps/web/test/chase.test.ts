import { describe, expect, it } from 'vitest';
import { ChaseRig } from '../src/game/render/chase';

describe('chase camera', () => {
  const settle = (rig: ChaseRig, speed: number, dt = 1 / 60) => {
    let d = 0;
    for (let i = 0; i < 5 / dt; i++) d = rig.update(0, speed, dt, 6.85);
    return d;
  };
  it('sits at the intended distance at speed, at any frame rate', () => {
    for (const fps of [20, 30, 60, 120]) expect(settle(new ChaseRig(), 27.8, 1 / fps), `${fps} fps`).toBeCloseTo(6.85 + 27.8 * 0.05, 2);
  });
  it('drops back under power, closes in under braking, and stays near the car', () => {
    const rig = new ChaseRig();
    const cruise = settle(rig, 20);
    let v = 20;
    let d = cruise;
    for (let i = 0; i < 30; i++) d = rig.update(0, (v += 8 / 60), 1 / 60, 6.85);
    expect(d).toBeGreaterThan(cruise + 0.2);
    for (let i = 0; i < 40; i++) d = rig.update(0, (v -= 14 / 60), 1 / 60, 6.85);
    expect(d).toBeLessThan(6.85 + v * 0.05 - 0.2);
    expect(d).toBeGreaterThan(5.5);
  });
  it('looks into a corner', () => {
    const rig = new ChaseRig();
    for (let i = 0; i < 60; i++) rig.update(i * 0.01, 20, 1 / 60, 6.85);
    expect(rig.lead.value).toBeGreaterThan(0.05);
  });
});
