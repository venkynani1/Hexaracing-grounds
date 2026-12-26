import { it, expect } from 'vitest';
import { WorldSim } from '../src/world/WorldSim';
import { Crew } from '../src/world/Crew';
import type { SquadService } from '../src/squad/SquadService';
import { NEUTRAL_INPUT, VEHICLES, stepVehicle, tune, initialVehicleState, driveEnv } from '@redline/shared';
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
