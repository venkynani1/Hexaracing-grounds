import { describe, expect, it } from 'vitest';
import { modelIndex, modelOf, TRAFFIC_MODELS, TRAFFIC_TYPES, TrafficSystem, createTestNetwork, type TrafficType } from '../src';

const types = Object.keys(TRAFFIC_MODELS) as TrafficType[];

describe('traffic models', () => {
  it('there are 50 and an ambulance, each with its own name and a believable size', () => {
    const all = types.filter((t) => t !== 'ambulance').flatMap((t) => TRAFFIC_MODELS[t].map((m) => ({ t, ...m })));
    expect(all).toHaveLength(50);
    expect(new Set(all.map((m) => m.key)).size).toBe(50);
    for (const m of all) {
      expect(m.width, m.key).toBeLessThanOrEqual(2.5);
      expect(m.length / TRAFFIC_TYPES[m.t].length, m.key).toBeGreaterThan(0.4);
      expect(m.length / TRAFFIC_TYPES[m.t].length, m.key).toBeLessThan(1.1);
    }
  });
  it('500 vehicles use every model, evenly enough', () => {
    for (const t of types) {
      const n = TRAFFIC_MODELS[t].map(() => 0);
      for (let id = 1; id <= 500; id++) n[modelIndex(t, id)]!++;
      expect(Math.min(...n), t).toBeGreaterThan((500 / n.length) * 0.4);
    }
    expect(modelOf('bus', 7)).toBe(modelOf('bus', 7));
  });
});

describe('turning at junctions', () => {
  it('indicates before turning and follows a curve instead of snapping round', () => {
    const net = createTestNetwork();
    const sys = new TrafficSystem(net, { seed: 5, count: 40, signal: () => 'G' });
    const last = new Map<number, { heading: number; x: number; z: number }>();
    let turns = 0;
    let warned = 0;
    let worst = 0;
    let jump = 0;
    const was = new Map<number, boolean>();
    for (let i = 0; i < 20 * 120; i++) {
      const before = new Map(sys.agents.map((a) => [a.id, a.turn]));
      sys.step(0.05, i * 50);
      for (const a of sys.agents) {
        const p = sys.pose(a);
        const q = last.get(a.id);
        if (q && Math.hypot(p.x - q.x, p.z - q.z) < 8) {
          const d = p.heading - q.heading;
          worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))));
          jump = Math.max(jump, Math.hypot(p.x - q.x, p.z - q.z));
        }
        if (a.conn && !was.get(a.id) && a.turn) turns++, before.get(a.id) === a.turn && warned++;
        was.set(a.id, !!a.conn);
        last.set(a.id, p);
      }
    }
    expect(turns).toBeGreaterThan(20);
    expect(warned / turns).toBeGreaterThan(0.95);
    expect(worst).toBeLessThan(0.35); // was a right angle in one step
    expect(jump).toBeLessThan(2);
  });
});
