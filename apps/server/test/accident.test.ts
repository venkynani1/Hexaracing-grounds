import { describe, expect, it } from 'vitest';
import { ACCIDENT, NEUTRAL_INPUT } from '@redline/shared';
import { chennaiMap } from '@redline/shared/map/chennai';
import { WorldSim } from '../src/world/WorldSim';

const map = chennaiMap();

function world() {
  const sim = new WorldSim({ seed: 'accident', trafficCount: 0, map });
  sim.spawn([{ teamId: 't', name: 't', start: 'kelambakkam' }]);
  sim.released = true;
  const heard: string[] = [];
  sim.onPenalty = (p) => heard.push(p.reason);
  const people = sim.walkers!;
  const w = map.net.edges.flatMap((e) => (e.cls === 3 ? people.walksOn(e.id) : [])).find((q) => q.len > 60)!;
  const car = sim.cars.get('t')!;
  let seq = 0;
  const step = (throttle: number) => (sim.pushInput('t', ++seq, { ...NEUTRAL_INPUT, throttle }), sim.step());
  /** Puts the car on that person, driving. */
  const ram = () => {
    const p = people.walkAt(w, sim.simMs);
    car.state = { ...car.state, x: p.x, z: p.z, heading: Math.atan2(w.fx, w.fz), vx: w.fx * 12, vz: w.fz * 12 };
  };
  return { sim, car, heard, step, ram };
}

describe('driving into a person', () => {
  it('stops the car for a moment and costs one penalty, then lets it drive on', () => {
    const { sim, car, heard, step, ram } = world();
    ram();
    step(1);
    expect(heard).toEqual(['accident']);
    expect(car.held?.reason).toBe('accident');
    const { x, z, health } = { ...car.state, health: car.state.health };
    for (let i = 0; i < ACCIDENT.stopMs / 50 - 2; i++) step(1);
    expect([car.state.x, car.state.z, car.state.health]).toEqual([x, z, health]);
    for (let i = 0; i < 4; i++) step(1);
    expect(car.held).toBeNull();
    // Still among people while pulling away: no second penalty.
    ram();
    step(1);
    expect(car.held).toBeNull();
    expect(heard).toHaveLength(1);
    // Later on it counts again.
    while (sim.simMs < car.accidentFreeUntil) (car.state = { ...car.state, vx: 0, vz: 0 }), step(0);
    ram();
    step(1);
    expect(heard).toEqual(['accident', 'accident']);
  });

  it('takes the clean-driving points of the next checkpoint only', () => {
    const { sim, car, step, ram } = world();
    step(0);
    ram();
    step(1);
    sim.release('t');
    const pass = (i: number) => {
      const cp = map.courses.kelambakkam!.checkpoints[i]!;
      car.state = { ...car.state, x: cp.x, z: cp.z, vx: 0, vz: 0 };
      step(0);
    };
    pass(0);
    pass(1);
    expect(sim.checkpointPasses.map((p) => p.clean)).toEqual([false, true]);
  });
});
