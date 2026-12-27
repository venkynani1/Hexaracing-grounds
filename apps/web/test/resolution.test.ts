import { describe, expect, it } from 'vitest';
import { ResolutionGovernor, SHARPNESS } from '../src/game/render/resolution';
import type { Quality } from '../src/game/scene';

const PHONE = { short: 412, dpr: 2.625 };
const MONITOR = { short: 1080, dpr: 1 };
const drawn = (g: ResolutionGovernor, s: typeof PHONE) => s.short / g.scale(s);
/** Runs `seconds` of frames, `ms` apart; `pause` adds one long frame every second. */
const run = (g: ResolutionGovernor, seconds: number, ms: number, t0 = 0, pause = 0) => {
  let t = t0;
  for (let n = 0; t < t0 + seconds * 1000; n++) g.frame((t += pause && n % Math.round(1000 / ms) === 0 ? pause : ms));
  return t;
};

describe('drawn resolution', () => {
  it('never falls below the floor of a preset on a phone, however slow it is', () => {
    for (const q of ['low', 'medium', 'high', 'ultra'] as Quality[]) {
      const g = new ResolutionGovernor(q);
      run(g, 60, 80);
      expect(drawn(g, PHONE), q).toBeCloseTo(SHARPNESS[q].floor, 5);
      expect(g.strained, q).toBe(true);
    }
  });
  it('reaches the full panel of a fast phone, and the preset size on a monitor', () => {
    const g = new ResolutionGovernor('high');
    run(g, 20, 16.7);
    expect(drawn(g, PHONE)).toBeCloseTo(1080, 5);
    expect(drawn(g, MONITOR)).toBeCloseTo(1080, 5);
    expect(drawn(g, { short: 360, dpr: 2 })).toBeCloseTo(720, 5);
  });
  it('gives up sharpness on low only where there is no graphics chip', () => {
    const least = (q: Quality, software: boolean) => {
      const g = new ResolutionGovernor(q, software);
      run(g, 60, 80);
      return drawn(g, PHONE);
    };
    expect(least('low', true)).toBeCloseTo(200, 5);
    expect(least('low', false)).toBeCloseTo(400, 5);
    expect(least('high', true)).toBeCloseTo(640, 5);
  });
  it('is not lowered by loading or by single pauses while streets stream in', () => {
    const g = new ResolutionGovernor('high');
    const before = drawn(g, PHONE);
    let t = run(g, 2.5, 200); // start-up
    t = run(g, 30, 25, t, 400);
    expect(drawn(g, PHONE)).toBeGreaterThanOrEqual(before);
    expect(g.strained).toBe(false);
  });
  it('does not climb back to a size that was too slow', () => {
    const g = new ResolutionGovernor('high');
    let t = run(g, 20, 16.7);
    t = run(g, 3.5, 50, t);
    const settled = drawn(g, PHONE);
    expect(settled).toBeLessThan(1080);
    run(g, 20, 16.7, t);
    expect(drawn(g, PHONE)).toBeCloseTo(settled, 5);
  });
});
