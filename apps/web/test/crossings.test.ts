import { describe, expect, it } from 'vitest';
import { chennaiMap } from '@redline/shared/map/chennai';
import { clearance, CROSSING, layoutCrossings } from '../src/game/render/crossings';

describe('signalised junctions on the real map', () => {
  const net = chennaiMap().net;
  const all = [...layoutCrossings(net).values()].flat();
  const painted = all.filter((a) => a.stripes.length);

  it('paints most real approaches', () => {
    const real = all.filter((a) => net.edges[a.edge]!.length >= 40);
    expect(real.length).toBeGreaterThan(100);
    expect(real.filter((a) => a.stripes.length).length / real.length).toBeGreaterThan(0.7);
    expect(real.filter((a) => a.pole).length / real.length).toBeGreaterThan(0.95);
  });

  it('never lays one crossing over another', () => {
    const stripes = painted.flatMap((a, i) =>
      a.stripes.map((o) => {
        const s = CROSSING.gap + CROSSING.depth / 2;
        const c = o + CROSSING.stripe / 2;
        return { i, x: a.x + a.hx * s - a.hz * c, z: a.z + a.hz * s + a.hx * c };
      }),
    );
    let close = 0;
    for (let i = 0; i < stripes.length; i++)
      for (let j = i + 1; j < stripes.length; j++) {
        const a = stripes[i]!;
        const b = stripes[j]!;
        if (a.i !== b.i && Math.abs(a.x - b.x) < 1 && Math.abs(a.z - b.z) < 1) close++;
      }
    expect(close).toBe(0);
  });

  it('stands every signal pole off the road', () => {
    for (const a of all) if (a.pole) expect(clearance(net, a.pole.x, a.pole.z, a.edge)).toBeGreaterThan(0);
  });
});
