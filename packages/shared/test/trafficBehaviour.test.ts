import { describe, expect, it } from 'vitest';
import { busStopAt, createTestNetwork, deEnds, deStop, driverOf, lanePoint, modelOf, trafficDemand, TrafficSystem, type TrafficAgent, type TrafficType } from '../src';

const net = createTestNetwork();
const DT = 0.05;
const agent = (id: number, type: TrafficType, de: number, lane: number, s: number, speed = 10): TrafficAgent => ({ id, type, de, lane, laneF: lane, s, speed, cruise: 1, conn: null, blocked: false, turn: 0 });
const signalled = [...Array(net.edges.length * 2).keys()].find((d) => deEnds(net, d).to.signal)!;
const empty = (light: () => 'R' | 'G' = () => 'G') => new TrafficSystem(net, { seed: 1, count: 0, signal: light });
const pick = (ok: (id: number) => boolean) => [...Array(500).keys()].map((i) => i + 1).find(ok)!;

describe('motorcycles', () => {
  it('ride between queuing cars to the front of a red light without touching them', () => {
    const ts = empty(() => 'R');
    const stop = deStop(net, signalled);
    const cars = [0, 1].flatMap((lane) => [0, 1, 2].map((k) => agent(10 + lane * 3 + k, 'car', signalled, lane, stop - 6 - k * 8, 0)));
    const bike = agent(1, 'motorcycle', signalled, 0, stop - 70);
    ts.agents.push(...cars, bike);
    let closest = Infinity;
    for (let i = 0; i < 20 * 40; i++) {
      ts.step(DT, i * 50);
      for (const c of cars) {
        const long = Math.abs(c.s - bike.s) - (modelOf('car', c.id).length + modelOf('motorcycle', 1).length) / 2;
        const side = Math.abs(c.laneF - bike.laneF) * net.laneWidth - (modelOf('car', c.id).width + modelOf('motorcycle', 1).width) / 2;
        closest = Math.min(closest, Math.max(long, side));
      }
    }
    expect(bike.s).toBeGreaterThan(Math.max(...cars.map((c) => c.s)) - 1);
    expect(bike.s).toBeLessThanOrEqual(stop);
    expect(closest).toBeGreaterThan(0.15);
  });
});

describe('stops at the kerb', () => {
  it('a city bus pulls in at a bus stop, waits, and drives on', () => {
    const de = [...Array(net.edges.length * 2).keys()].find((d) => busStopAt(net, d) !== null)!;
    const at = busStopAt(net, de)!;
    const id = pick((i) => modelOf('bus', i).key.startsWith('bus-city'));
    const ts = empty();
    const bus = agent(id, 'bus', de, 0, 25);
    ts.agents.push(bus);
    let stood = 0;
    let where = 0;
    let side = 0;
    for (let i = 0; i < 20 * 90 && bus.de === de && !bus.conn; i++) {
      ts.step(DT, i * 50);
      if (bus.halt?.until) (stood += DT), (where = bus.s), (side = bus.laneF);
    }
    expect(stood).toBeGreaterThan(7);
    expect(stood).toBeLessThan(18);
    expect(Math.abs(where - at)).toBeLessThan(5);
    expect(side).toBeGreaterThan(1); // kerb lane, pulled in
    expect(bus.de !== de || bus.conn).toBeTruthy();
  });
  it('autos stop for passengers in a busy city', () => {
    const ts = new TrafficSystem(net, { seed: 4, count: 60, mix: { auto: 1 } });
    const served = new Set<number>();
    for (let i = 0; i < 20 * 180; i++) {
      ts.step(DT, i * 50);
      for (const a of ts.agents) if (a.halt?.until) served.add(a.id);
    }
    expect(served.size).toBeGreaterThan(5);
  });
});

describe('drivers', () => {
  it('come in three kinds, and an impatient one follows closer than a careful one', () => {
    const kinds = new Set([...Array(200).keys()].map((i) => driverOf('car', i)));
    expect([...kinds].sort()).toEqual(['careful', 'impatient', 'normal']);
    const gap = (kind: string) => {
      const ts = empty(() => 'R');
      const id = pick((i) => i > 1 && driverOf('car', i) === kind);
      const stop = deStop(net, signalled);
      const lead = agent(1, 'car', signalled, 0, stop - 10, 0);
      const me = agent(id, 'car', signalled, 0, stop - 80);
      ts.agents.push(lead, me);
      for (let i = 0; i < 20 * 25; i++) ts.step(DT, i * 50);
      return lead.s - me.s - (modelOf('car', 1).length + modelOf('car', id).length) / 2;
    };
    expect(gap('careful')).toBeGreaterThan(gap('impatient') + 0.5);
  });
  it('follow a moving squad car instead of braking as if it stood still', () => {
    const ts = empty();
    const a = agent(1, 'car', 2, 0, 40, 12);
    ts.agents.push(a);
    let ahead = 62;
    let slowest = 99;
    for (let i = 0; i < 20 * 6; i++) {
      const p = lanePoint(net, 2, 0, ahead);
      const v = 12;
      ts.step(DT, i * 50, [{ x: p.x, z: p.z, vx: Math.sin(p.heading) * v, vz: Math.cos(p.heading) * v }]);
      ahead += v * DT;
      slowest = Math.min(slowest, a.speed);
    }
    expect(slowest).toBeGreaterThan(8);
  });
});

describe('ambulances', () => {
  it('traffic moves to the kerb, and a red light does not hold them', () => {
    const ts = empty(() => 'R');
    const amb = agent(1, 'ambulance', signalled, 0, 30, 12);
    const ahead = agent(2, 'car', signalled, 0, 75, 10);
    ts.agents.push(amb, ahead);
    let moved = false;
    let passed = false;
    for (let i = 0; i < 20 * 60 && !passed; i++) {
      ts.step(DT, i * 50);
      if (ahead.de === signalled && ahead.lane === 1) moved = true;
      passed = !!amb.conn || amb.de !== signalled;
    }
    expect(moved).toBe(true);
    expect(passed).toBe(true);
    expect(ahead.de).toBe(signalled);
  });
});

describe('the evening rush', () => {
  it('fills the road, then eases before the finish', () => {
    expect(trafficDemand(5 * 60_000)).toBeCloseTo(0.8);
    expect(trafficDemand(30 * 60_000)).toBe(1);
    expect(trafficDemand(50 * 60_000)).toBeLessThan(0.9);
  });
  it('vehicles only join or leave where no player can see it', () => {
    const ts = new TrafficSystem(net, { seed: 8, count: 60 });
    const player = { x: net.nodes[0]!.x, z: net.nodes[0]!.z };
    for (const demand of [0.5, 1]) {
      ts.demand = demand;
      for (let i = 0; i < 20 * 40; i++) {
        const before = new Map(ts.agents.map((a) => [a.id, ts.pose(a)]));
        ts.step(DT, i * 50, [player]);
        const after = new Map(ts.agents.map((a) => [a.id, ts.pose(a)]));
        for (const [id, p] of [...before, ...after]) if (!before.has(id) || !after.has(id)) expect(Math.hypot(p.x - player.x, p.z - player.z)).toBeGreaterThan(400);
      }
      expect(ts.agents.length).toBeCloseTo(60 * demand, -0.5);
    }
  });
});

it('junctions never lock up: nothing stands still for minutes', () => {
  const ts = new TrafficSystem(net, { seed: 11, count: 120 });
  let longest = 0;
  for (let i = 0; i < 20 * 420; i++) {
    ts.step(DT, i * 50, [{ x: 0, z: 0 }]);
    for (const a of ts.agents) longest = Math.max(longest, a.wait ?? 0);
  }
  expect(longest).toBeLessThan(150);
});
