import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, Predictor, ProceduralBuildings, Roadside, stationExclusions, WRONG_SIDE } from '@redline/shared';
import { chennaiMap } from '@redline/shared/map/chennai';
import { WorldSim } from '../src/world/WorldSim';

const map = chennaiMap();

describe('solid roadside on the server', () => {
  it('moves the car exactly as the phone predicted, crashes included', () => {
    const sim = new WorldSim({ seed: 'parity', trafficCount: 0, map });
    sim.spawn([{ teamId: 't', name: 't', start: 'kelambakkam' }]);
    sim.released = true;
    const ex = stationExclusions(map);
    const pb = new ProceduralBuildings(map.net, 'parity', ex);
    const pred = new Predictor(map.net, (x, z) => pb.near(x, z, 40), new Roadside(map, 'parity', ex));
    pred.released = true;
    const car = sim.cars.get('t')!;
    pred.state = { ...car.state };
    let struck = 0;
    for (let i = 1; i <= 800; i++) {
      const input = { ...NEUTRAL_INPUT, throttle: 1, steer: Math.sin(i / 17) * 0.9 };
      const before = car.state.health;
      const stuck = car.stuckMs;
      sim.pushInput('t', i, input);
      sim.step();
      pred.step(input);
      if (car.state.health < before) struck++;
      if (stuck > 5_900 && car.stuckMs === 0) pred.state = { ...car.state }; // automatic reset to the lane
      expect(Math.hypot(car.state.x - pred.state!.x, car.state.z - pred.state!.z)).toBeLessThan(1e-6);
    }
    expect(struck).toBeGreaterThan(0);
  });

  it('gives a penalty for staying on the wrong side, and the next checkpoint is not clean', () => {
    const sim = new WorldSim({ seed: 'wrong', trafficCount: 0, map });
    sim.spawn([{ teamId: 't', name: 't', start: 'kelambakkam' }]);
    sim.released = true;
    const net = map.net;
    const e = net.edges.filter((r) => !r.oneway && r.cls === 3).sort((p, q) => q.length - p.length)[0]!;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const [fx, fz] = [(b.x - a.x) / e.length, (b.z - a.z) / e.length];
    const car = sim.cars.get('t')!;
    const heard: string[] = [];
    sim.onPenalty = (p) => heard.push(p.reason);
    const mid = e.length / 2;
    for (let i = 1; i <= (WRONG_SIDE.graceMs + 500) / 50; i++) {
      car.state = { ...car.state, x: a.x + fx * mid + fz * 1.75, z: a.z + fz * mid - fx * 1.75, heading: Math.atan2(fx, fz), vx: fx * 10, vz: fz * 10 };
      sim.pushInput('t', i, { ...NEUTRAL_INPUT, throttle: 0.3 });
      sim.step();
    }
    expect(heard).toEqual(['wrong_side']);
    const cp = map.courses.kelambakkam!.checkpoints[0]!;
    car.state = { ...car.state, x: cp.x, z: cp.z, vx: 0, vz: 0 };
    sim.pushInput('t', 999, NEUTRAL_INPUT);
    sim.step();
    expect(sim.checkpointPasses).toHaveLength(1);
    expect(sim.checkpointPasses[0]!.clean).toBe(false);
  });
});
