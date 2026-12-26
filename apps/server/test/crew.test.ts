import { it, expect } from 'vitest';
import { WorldSim } from '../src/world/WorldSim';
import { Crew } from '../src/world/Crew';
import type { SquadService } from '../src/squad/SquadService';
import { NEUTRAL_INPUT, VEHICLES, stepVehicle, tune, initialVehicleState, driveEnv, SETUP_LOCK_MS, type VehicleInput, type VehicleState } from '@redline/shared';
import { routePlanner } from '../../web/src/crew/route';
import { chennaiMap } from '@redline/shared/map/chennai';
function setup() {
  const sim = new WorldSim({ seed: 'x', trafficCount: 0 });
  sim.spawn([
    { name: 'A', teamId: 'a' },
    { name: 'B', teamId: 'b' },
  ]);
  sim.released = true;
  let cr = 500;
  const squad = {
    credits: () => cr,
    addCredits: (_: string, n: number) => (cr += n),
    onTeamChanged: () => {},
  } as unknown as SquadService;
  const crew = new Crew(
    sim,
    squad,
    'seed',
    () => {},
    () => {},
  );
  crew.step(180000);
  return { sim, crew, c: sim.cars.get('a')!, squad };
}
it('matches tuning costs, thermal limits and snapshot recovery', () => {
  const { crew, c } = setup();
  expect(crew.act('a', 'CAPTAIN', { kind: 'mode', value: 'Sprint' }, 180000)).toBeTruthy();
  expect(crew.act('a', 'ENGINEER', { kind: 'mode', value: 'Sprint' }, 180000)).toBe('');
  c.lastInput = { ...NEUTRAL_INPUT, throttle: 1 };
  crew.step(181000);
  const saved = structuredClone(crew.snapshot());
  for (let i = 2; i <= 15; i++) crew.step(180000 + i * 1000);
  expect(c.tune).toBe('Limited');
  crew.restore(saved);
  expect(c.tune).toBe('Sprint');
  const fuel = (mode: 'Eco' | 'Road') =>
    stepVehicle(
      { ...initialVehicleState(0, 0, 0), vz: 21 },
      c.lastInput,
      tune(VEHICLES.vortex_gt, mode),
      driveEnv(true, false),
      0.05,
    ).fuel;
  expect(fuel('Eco')).toBeGreaterThan(fuel('Road'));
});
it('requires all four distinct legs, keeps keys private and pays once', () => {
  const { crew, c, squad } = setup();
  const t = 181000,
    ans = (r: 'CAPTAIN' | 'DECEIVER' | 'ENGINEER', value: string) =>
      crew.act('a', r, { kind: 'answer', round: 0, value }, t);
  expect(ans('CAPTAIN', '11')).toBeTruthy();
  const task = (r: 'CAPTAIN' | 'DECEIVER' | 'ENGINEER') => crew.view(c, r, t).task!;
  crew.act('a', 'ENGINEER', { kind: 'mode', value: 'Eco' }, t);
  const [x, y] = task('ENGINEER').prompt.match(/\d+/g)!.map(Number);
  expect(ans('ENGINEER', String(x! * y!))).toBe('');
  const d = task('DECEIVER'),
    offset = Number(d.prompt.split(' ').at(-1));
  expect(
    ans(
      'DECEIVER',
      d.choices.find((x) => {
        const [a, b] = x.slice(2).split('/').map(Number);
        return b! - a! !== offset;
      })!,
    ),
  ).toBe('');
  expect(task('CAPTAIN').relayed).toBe('··');
  expect(ans('CAPTAIN', task('ENGINEER').key + task('DECEIVER').key)).toBe('');
  expect(task('CAPTAIN').done).toBe(false);
  c.state.vz = 11;
  for (let i = 0; i < 6; i++) crew.step(t + i * 1000);
  expect(task('CAPTAIN').done).toBe(true);
  expect(squad.credits('a')).toBe(540);
  expect(ans('CAPTAIN', '11')).toBeTruthy();
  expect(squad.credits('a')).toBe(540);
});
it('blocks duplicate supply orders, hides radar and authenticates signal checks', () => {
  const { crew, c, squad } = setup();
  const order = { kind: 'buy', value: 'Fuel', round: 0 } as const;
  expect(crew.act('a', 'CAPTAIN', order, 180000)).toBe('');
  expect(crew.act('a', 'CAPTAIN', order, 180001)).toBeTruthy();
  expect(squad.credits('a')).toBe(435);
  expect(c.state.fuel).toBe(85);
  expect(crew.view(c, 'ENGINEER', 180000).radar).toEqual([]);
  expect(crew.view(c, 'DECEIVER', 180000).radar).toHaveLength(1);
  expect(crew.view(c, 'CAPTAIN', 180000).packet?.check).toBeUndefined();
  expect(crew.act('a', 'RACER', { kind: 'resolve', value: 'True', round: 200000 }, 180000)).toBeTruthy();
});
it('does not reverse when a disconnected driver comes to rest', () => {
  const { sim, c } = setup();
  for (let i = 0; i < 200; i++) sim.step();
  expect(Math.hypot(c.state.vx, c.state.vz)).toBe(0);
});
for (const get of [chennaiMap])
  it('routes from a real start to the next gate on ' + get.name, () => {
    const map = get(),
      st = map.starts.find((x) => x.verified)!,
      p = st.spawn[0]!;
    const nav = routePlanner(map)({ ...p, h: p.heading, cs: st.code, cp: 0 }, 'Quick');
    expect(nav?.metres).toBeGreaterThan(0);
    expect(nav?.points.at(-1)).toBe(map.courses[st.code]!.checkpoints[0]);
  });

it('lets only the Engineer change the workshop settings, one part at a time, and keeps them over a restart', () => {
  const { crew, c } = setup();
  const fit = (value: string, t: number, role: 'ENGINEER' | 'CAPTAIN' = 'ENGINEER') => crew.act('a', role, { kind: 'setup', value }, t);
  expect(fit('tyres:2', 180000, 'CAPTAIN')).toBeTruthy();
  for (const bad of ['tyres:3', 'wings:1', 'tyres', 'tyres:12']) expect(fit(bad, 180000)).toBeTruthy();
  expect(fit('tyres:2', 180000)).toBe('');
  expect(c.setup).toBe('211');
  expect(fit('gears:0', 181000)).toBeTruthy();
  expect(fit('gears:0', 180000 + SETUP_LOCK_MS)).toBe('');
  const saved = structuredClone(crew.snapshot());
  c.setup = undefined;
  crew.restore(saved);
  expect(c.setup).toBe('201');
  // a snapshot written before this setting existed
  delete (saved.teams[0]![1] as Partial<(typeof saved.teams)[0][1]>).setup;
  crew.restore(saved);
  expect(c.setup).toBe('111');
});
it('makes every workshop setting a trade: better in one place, worse in another', () => {
  const run = (setup: string, input: Partial<VehicleInput>, v: number, rain: boolean, s: number, bump = 0) => {
    let a: VehicleState = { ...initialVehicleState(0, 0, 0), vz: v, gear: v > 20 ? 4 : 1 };
    for (let i = 0; i < s * 20; i++) a = stepVehicle(a, { ...NEUTRAL_INPUT, ...input }, tune(VEHICLES.vortex_gt, 'Road', setup), { ...driveEnv(true, rain), bump }, 0.05);
    return { v: Math.hypot(a.vx, a.vz), z: a.z, fuel: a.fuel, turned: Math.abs(a.heading) };
  };
  const stop = (s: string, rain: boolean) => run(s, { brake: 1 }, 27, rain, 6).z;
  expect(stop('011', false)).toBeLessThan(stop('111', false));
  expect(stop('211', false)).toBeGreaterThan(stop('111', false));
  expect(stop('211', true)).toBeLessThan(stop('111', true));
  expect(stop('011', true)).toBeGreaterThan(stop('111', true));
  const go = (s: string, from: number, secs: number) => run(s, { throttle: 1 }, from, false, secs);
  expect(go('101', 25, 4).v).toBeGreaterThan(go('121', 25, 4).v);
  expect(go('101', 0, 2.5).v).toBeLessThan(go('121', 0, 2.5).v);
  expect(go('101', 25, 4).fuel).toBeLessThan(go('121', 25, 4).fuel);
  expect(run('110', {}, 20, false, 0.2, 1).v).toBeGreaterThan(run('112', {}, 20, false, 0.2, 1).v);
  expect(run('112', { steer: 1, throttle: 0.4 }, 22, false, 1.5).turned).toBeGreaterThan(run('110', { steer: 1, throttle: 0.4 }, 22, false, 1.5).turned);
});
it('warns the crew when rain starts, and gives the Captain the weather and live queues', () => {
  const { sim, crew, c } = setup();
  const at = 34 * 60000;
  expect(crew.view(c, 'CAPTAIN', at).weather).toEqual({ rain: false, changesIn: 180 });
  expect(crew.view(c, 'CAPTAIN', 20 * 60000).weather).toEqual({ rain: false, changesIn: null });
  expect(crew.view(c, 'DECEIVER', at).weather).toBeUndefined();
  expect(crew.view(c, 'DECEIVER', at).roads).toBeUndefined();
  sim.rain = true;
  for (let i = 0; i < 4; i++) sim.traffic.agents.push({ id: 900 + i, type: 'car', de: 6, lane: 0, laneF: 0, s: 10 + i * 8, speed: 0.5, cruise: 1, conn: null, turn: 0, blocked: false });
  crew.step(38 * 60000);
  const v = crew.view(c, 'CAPTAIN', 38 * 60000);
  expect(v.weather).toEqual({ rain: true, changesIn: 420 });
  expect(v.note).toContain('Safe route');
  expect(v.roads!.slow).toEqual([[3, 0.12]]);
  expect(crew.view(c, 'RACER', 38 * 60000).roads).toEqual(v.roads);
});
it('plans around queues, and the safe route meets less flooding than the quick one', () => {
  const map = chennaiMap();
  const plan = routePlanner(map);
  const wet = { rev: 1, rain: true, closures: [], slowRoads: [], fuelPriceMul: 1, announcement: null, beats: [] };
  let quick = 0;
  let safe = 0;
  for (const st of map.starts.filter((x) => x.verified)) {
    const car = { ...st.spawn[0]!, h: st.spawn[0]!.heading, cs: st.code, cp: 0 };
    quick += plan(car, 'Quick', wet)!.water;
    safe += plan(car, 'Safe', wet)!.water;
  }
  expect(quick).toBeGreaterThan(0);
  expect(safe).toBeLessThan(quick);
  // block the quick road with a queue: the time goes up, or another road is taken
  const st = map.starts.find((x) => x.verified)!;
  const car = { ...st.spawn[0]!, h: st.spawn[0]!.heading, cs: st.code, cp: 0 };
  const free = plan(car, 'Quick')!;
  const on = new Set(free.points.map((p) => p.x + '/' + p.z));
  const slow = map.net.edges.filter((e) => on.has(map.net.nodes[e.a]!.x + '/' + map.net.nodes[e.a]!.z) && on.has(map.net.nodes[e.b]!.x + '/' + map.net.nodes[e.b]!.z)).map((e) => [e.id, 0.12] as [number, number]);
  const jam = plan(car, 'Quick', null, { rev: 7, slow })!;
  expect(jam.minutes > free.minutes || jam.metres > free.metres).toBe(true);
});
