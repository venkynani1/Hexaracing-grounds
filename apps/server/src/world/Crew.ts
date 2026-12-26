import {
  CALLS,
  MODE_LIST,
  ITEMS,
  STORE,
  OPS,
  ROLES,
  BEATS,
  MONSOON_END_MS,
  SETUP,
  SETUP_LOCK_MS,
  SETUP_PARTS,
  STANDARD_SETUP,
  type RoadReport,
  type SetupPart,
  createRng,
  type Order,
  type Mode,
  type Role,
  type CrewView,
} from '@redline/shared';
import type { WorldSim, SimCar } from './WorldSim';
import type { SquadService } from '../squad/SquadService';

const start = 180000,
  end = 3000000,
  period = 90000;
/** The Captain's weather desk sees rain coming this long before it falls. */
const FORECAST_MS = 4 * 60000;
const monsoon = BEATS.find((b) => b.id === 'MONSOON_PROTOCOL')!.atMs;
const clamp = (x: number, max = 100) => Math.max(0, Math.min(max, x));
type Packet = { text: string; check: string; fake: boolean; expires: number; from: string };
function fresh() {
  return {
    heat: 78,
    battery: 80,
    mode: 'Road' as Mode,
    limited: false,
    course: 'Quick' as CrewView['course'],
    shield: 0,
    lock: 0,
    setup: STANDARD_SETUP,
    fitUntil: 0,
    fix: 0,
    scan: 0,
    spoof: 0,
    purchased: 0,
    scanUntil: 0,
    call: '',
    callUntil: 0,
    note: '',
    noteUntil: 0,
    packet: null as Packet | null,
    nextPacket: 0,
    id: -1,
    drive: 0,
    ready: [] as Role[],
    sent: [] as Role[],
    count: 0,
    done: false,
    blocked: {} as Partial<Record<Role, number>>,
    stats: { RACER: 0, ENGINEER: 0, DECEIVER: 0, CAPTAIN: 0 },
    redeemed: [] as string[],
  };
}
type State = ReturnType<typeof fresh>;
const titles: Record<Role, string[]> = {
  RACER: ['Steady hands', 'Cruise control', 'Precision driver'],
  ENGINEER: ['Power tech', 'Systems specialist', 'Chief engineer'],
  DECEIVER: ['Signal scout', 'Truth finder', 'Intelligence lead'],
  CAPTAIN: ['Dispatcher', 'Crew leader', 'Mission commander'],
};
function puzzle(seed: string, id: number, team: string) {
  const rng = createRng(seed, 'crew/' + team + '/' + id);
  const a = rng.int(7) + 2,
    b = rng.int(6) + 2,
    k = rng.int(9) + 1,
    j = rng.int(9) + 1;
  const x = rng.int(80) + 10,
    y = rng.int(80) + 10,
    odd = rng.int(3);
  const value = id % 3 === 0 ? a * b : id % 3 === 1 ? 100 - a * b : a + b;
  const phrase = [
    a + ' banks × ' + b + ' A. Total current?',
    '100 W minus ' + a + ' loads of ' + b + ' W. Spare watts?',
    a + ' V and ' + b + ' V in series. Total voltage?',
  ][id % 3]!;
  const answers = [value - 2, value + 1];
  answers.splice(rng.int(3), 0, value);
  const signals = ['A', 'B', 'C'].map((c, i) => c + ' ' + (x + i) + '/' + (y + i + (i === odd ? 1 : 0)));
  return {
    phrase,
    answers: answers.map(String),
    value: String(value),
    signals,
    odd: signals[odd]!,
    offset: y - x,
    k: String(k),
    j: String(j),
  };
}
export class Crew {
  states = new Map<string, State>();
  broadcast = '';
  broadcastUntil = 0;
  private roads: RoadReport = { rev: 0, slow: [] };
  private surveyAt = 0;
  private wet = false;
  constructor(
    private sim: WorldSim,
    private squad: SquadService,
    private seed: string,
    private ticker: (s: string) => void,
    private log: (id: string, event: string, p: unknown) => void,
  ) {}
  get(id: string) {
    if (!this.states.has(id)) this.states.set(id, fresh());
    return this.states.get(id)!;
  }
  snapshot() {
    return { teams: [...this.states], broadcast: this.broadcast, until: this.broadcastUntil };
  }
  restore(data: ReturnType<Crew['snapshot']>) {
    // A snapshot from before a setting existed starts with that setting's standard.
    this.states = new Map(data.teams.map(([id, s]) => [id, { ...fresh(), ...s }]));
    this.broadcast = data.broadcast;
    this.broadcastUntil = data.until;
    for (const car of this.sim.cars.values()) this.apply(car, this.get(car.teamId));
  }
  private apply(c: SimCar, s: State) {
    c.tune = s.limited ? 'Limited' : s.mode;
    c.setup = s.setup;
  }
  private note(s: State, t: number, text: string) {
    s.note = text;
    s.noteUntil = t + 9000;
  }
  private money(id: string, n: number, why: string) {
    this.squad.addCredits(id, n);
    this.squad.onTeamChanged(id);
    this.log(id, 'crew.credits', { delta: n, why, tick: this.sim.tick });
  }
  private mark(c: SimCar, s: State, r: Role, t: number) {
    if (s.ready.includes(r)) return;
    s.ready.push(r);
    const n = ++s.stats[r];
    if ([1, 4, 9].includes(n)) {
      s.redeemed.push(titles[r][[1, 4, 9].indexOf(n)]!);
      this.money(c.teamId, 5, r + ' objective ' + n);
    }
    if (s.ready.length === 4 && !s.done) {
      s.done = true;
      s.count++;
      this.money(c.teamId, 20, 'relay ' + s.id);
      this.note(s, t, 'Relay complete · +20 credits');
      this.ticker(c.name + ' cleared ' + OPS[s.id % OPS.length]!.title + ' · ' + s.count + ' relays');
    }
  }
  private round(s: State, t: number) {
    const id = t < start || t >= end ? -1 : Math.floor((t - start) / period);
    if (s.id !== id) {
      s.id = id;
      s.ready = [];
      s.sent = [];
      s.drive = 0;
      s.done = false;
      s.blocked = {};
    }
  }
  private packet(id: string, t: number, fake: boolean, from: string) {
    const rng = createRng(this.seed, 'report/' + id + '/' + Math.floor(t / 1000));
    const n = rng.int(70) + 10,
      d = rng.int(8) + 1;
    const text = rng.pick(['Fuel detour', 'Radar contact', 'Tunnel alert', 'Supply convoy']);
    return {
      text: text + ' · ' + n + ' → ' + (n + d + (fake ? 1 : 0)),
      check: 'Authentic relays add ' + d,
      fake,
      expires: t + 20000,
      from,
    };
  }
  /** Which roads are moving slower than they should, from the traffic itself. The same report for every squad. */
  private survey(t: number) {
    if (t < this.surveyAt && t > this.surveyAt - 10000) return;
    this.surveyAt = t + 10000;
    const seen = new Map<number, { n: number; v: number }>();
    for (const a of this.sim.traffic.agents) {
      if (a.conn) continue;
      const e = seen.get(a.de >> 1) ?? { n: 0, v: 0 };
      e.n++;
      e.v += a.speed;
      seen.set(a.de >> 1, e);
    }
    const slow: RoadReport['slow'] = [];
    for (const [id, { n, v }] of seen) {
      const share = v / n / this.sim.net.edges[id]!.speedLimit;
      if (n >= 3 && share < 0.55) slow.push([id, Math.round(Math.max(0.12, share) * 100) / 100]);
    }
    slow.sort((a, b) => a[1] - b[1]);
    this.roads = { rev: Math.floor(t / 10000), slow: slow.slice(0, 80) };
  }
  // One second of sim time at a time. Pauses and clock jumps never grant distance.
  step(t: number) {
    this.survey(t);
    for (const c of this.sim.cars.values()) {
      const s = this.get(c.teamId);
      this.round(s, t);
      if (t >= end) {
        c.tune = 'Road';
        c.setup = s.setup = STANDARD_SETUP;
        s.mode = 'Road';
        s.limited = false;
        s.packet = null;
        continue;
      }
      const speed = Math.hypot(c.state.vx, c.state.vz) * 3.6;
      const moving = this.sim.released && !c.held && !c.auto && c.ticksSinceInput < 20;
      const load = moving ? c.lastInput.throttle : 0;
      const target =
        68 +
        load * 25 +
        (s.mode === 'Sprint' ? 24 * load : s.mode === 'Chill' ? -22 : s.mode === 'Eco' ? -8 : 0) +
        (c.lastInput.nitro && load ? 12 : 0) +
        (100 - c.state.health) * 0.08 -
        (this.sim.rain ? 4 : 0);
      s.heat = clamp(s.heat + ((s.limited ? 67 : target) - s.heat) * 0.09, 125);
      s.battery = clamp(s.battery + (s.mode === 'Sprint' && load > 0 ? -1.8 : s.mode === 'Eco' ? 2 : 0.6));
      if (s.battery < 2 && s.mode === 'Sprint') {
        s.mode = 'Road';
        this.note(s, t, 'Battery reserve · Road mode restored');
      }
      if (s.heat >= 105 && !s.limited) {
        s.limited = true;
        s.mode = 'Chill';
        this.note(s, t, 'Overheat · cooling until 88°C');
      }
      if (s.heat <= 88 && s.limited) {
        s.limited = false;
        s.mode = 'Road';
      }
      this.apply(c, s);
      if (s.id >= 0 && !s.done && moving && s.drive < 5) {
        const o = OPS[s.id % OPS.length]!;
        if (speed >= o.speed && speed <= o.max && !this.sim.isGhost(c) && ++s.drive === 5) this.mark(c, s, 'RACER', t);
      }
      if (s.packet && s.packet.expires <= t) {
        s.packet = null;
        this.note(s, t, 'Unverified report expired');
      }
      if (t >= start && !s.packet && s.shield <= t && t >= s.nextPacket) {
        s.packet = this.packet(
          c.teamId,
          t,
          createRng(this.seed, 'feed/' + Math.floor(t / 1000) + c.teamId).int(2) === 0,
          '',
        );
        s.nextPacket = t + 42000;
      }
    }
    // last, so that nothing routine hides it
    if (this.sim.rain !== this.wet) {
      this.wet = this.sim.rain;
      const text = this.wet
        ? 'Heavy rain · Captain: Safe route · Engineer: Wet mode, 38 psi · Racer: brake early'
        : 'Rain has stopped · roads are drying';
      for (const c of this.sim.cars.values()) this.note(this.get(c.teamId), t, text);
    }
  }
  act(team: string, role: Role, o: Order, t: number): string {
    const c = this.sim.cars.get(team);
    if (!c || !o || typeof o.value !== 'string' || o.value.length > 90) return 'Invalid crew command';
    const s = this.get(team),
      v = o.value;
    this.round(s, t);
    if (o.kind === 'call' && CALLS[role].includes(v)) {
      s.call = role + ' · ' + v;
      s.callUntil = t + 6500;
      return '';
    }
    if (t >= end) return 'Final assessment in progress';
    if (role === 'ENGINEER' && o.kind === 'mode' && MODE_LIST.includes(v as Mode)) {
      if (s.limited || s.lock > t) return 'Power switching locked';
      if (v === 'Sprint' && s.battery < 15) return 'Need 15 charge';
      s.mode = v as Mode;
      s.lock = t + 3000;
      this.apply(c, s);
      return '';
    }
    if (role === 'ENGINEER' && o.kind === 'setup') {
      const [part, pick] = v.split(':') as [SetupPart, string];
      const i = SETUP_PARTS.indexOf(part);
      if (i < 0 || !/^[012]$/.test(pick ?? '')) return 'Invalid crew command';
      if (s.fitUntil > t) return 'Still fitting the last part';
      if (s.setup[i] === pick) return '';
      s.setup = s.setup.slice(0, i) + pick + s.setup.slice(i + 1);
      s.fitUntil = t + SETUP_LOCK_MS;
      this.apply(c, s);
      this.note(s, t, 'Workshop · ' + part + ' ' + SETUP[part][Number(pick)]!.name);
      return '';
    }
    if (role === 'ENGINEER' && o.kind === 'repair') {
      if (s.fix > t || s.battery < 30 || c.state.health >= 100) return 'Needs damage and 30 charge';
      c.state.health = clamp(c.state.health + 10);
      s.fix = t + 60000;
      s.battery -= 30;
      this.note(s, t, 'Field repair · +10 health');
      return '';
    }
    if (role === 'CAPTAIN' && o.kind === 'route' && ['Quick', 'Short', 'Safe', 'Station'].includes(v)) {
      s.course = v as CrewView['course'];
      s.call = 'CAPTAIN · ' + v + ' route';
      s.callUntil = t + 6500;
      return '';
    }
    if (role === 'CAPTAIN' && o.kind === 'buy' && ITEMS.includes(v as keyof typeof STORE)) {
      const item = v as keyof typeof STORE,
        cost = STORE[item].price;
      if (o.round !== s.purchased || s.purchased >= 8 || this.squad.credits(team) < cost || c.held || c.auto)
        return 'Order unavailable · check funds, pit status or stock';
      const a = c.state;
      if (
        {
          Fuel: a.fuel,
          Repair: a.health,
          Tyres: a.tires,
          Boost: a.nitro,
          Battery: s.battery,
          Cover: s.shield > t ? 100 : 0,
        }[item] >= 100
      )
        return 'Already full';
      switch (item) {
        case 'Fuel':
          a.fuel = clamp(a.fuel + 10);
          break;
        case 'Repair':
          a.health = clamp(a.health + 15);
          break;
        case 'Tyres':
          a.tires = clamp(a.tires + 25);
          break;
        case 'Boost':
          a.nitro = 100;
          break;
        case 'Battery':
          s.battery = clamp(s.battery + 40);
          break;
        case 'Cover':
          s.shield = t + 90000;
          s.packet = null;
          break;
      }
      s.purchased++;
      this.money(team, -cost, item);
      this.note(s, t, item + ' delivered · −' + cost + ' cr');
      return '';
    }
    if (role === 'DECEIVER') {
      if (o.kind === 'scan' && s.scan <= t) {
        s.scan = t + 30000;
        s.scanUntil = t + 12000;
        return '';
      }
      if (o.kind === 'shield' && s.battery >= 20 && s.shield <= t && s.lock <= t) {
        s.battery -= 20;
        s.shield = t + 30000;
        s.packet = null;
        return '';
      }
      if (o.kind === 'spoof' && s.spoof <= t && t >= start && s.battery >= 15) {
        const target = [...this.sim.cars.values()].find((x) => String(x.cid) === v && x !== c);
        if (!target) return 'Select a rival';
        const other = this.get(target.teamId);
        if (other.packet || other.shield > t) return 'Channel protected or busy';
        s.battery -= 15;
        s.spoof = t + 60000;
        other.packet = this.packet(target.teamId, t, true, c.name);
        this.note(s, t, 'Decoy sent');
        return '';
      }
      if (
        o.kind === 'resolve' &&
        s.packet &&
        o.round === s.packet.expires &&
        s.packet.expires > t &&
        ['False', 'True'].includes(v)
      ) {
        const p = s.packet;
        s.packet = null;
        if ((v === 'False') === p.fake) {
          this.note(
            s,
            t,
            (p.fake ? 'False report blocked' : 'Report verified') + (p.from ? ' · ' + p.from : '') + ' · +5 cr',
          );
          this.money(team, 5, 'signal check');
        } else {
          s.battery = clamp(s.battery - 10);
          this.note(s, t, 'Wrong classification · −10 charge');
        }
        return '';
      }
    }
    if (s.id < 0 || o.round !== s.id || s.done) return 'Action unavailable';
    if ((s.blocked[role] ?? 0) > t) return 'Recalibrating · wait 5 seconds';
    if (
      o.kind === 'relay' &&
      s.ready.includes(role) &&
      !s.sent.includes(role) &&
      ['ENGINEER', 'DECEIVER'].includes(role)
    ) {
      s.sent.push(role);
      return '';
    }
    if (o.kind !== 'answer' || s.ready.includes(role) || role === 'RACER') return 'Action unavailable';
    const p = puzzle(this.seed, s.id, team);
    if (role === 'ENGINEER' && s.mode !== OPS[s.id % OPS.length]!.mode) return 'Set the requested power mode first';
    if (role === 'CAPTAIN' && (!s.ready.includes('ENGINEER') || !s.ready.includes('DECEIVER')))
      return 'Waiting for both keys';
    if (v !== { ENGINEER: p.value, DECEIVER: p.odd, CAPTAIN: p.k + p.j }[role]) {
      s.blocked[role] = t + 5000;
      return 'Incorrect · retry in 5 seconds';
    }
    this.mark(c, s, role, t);
    return '';
  }
  private forecast(t: number) {
    const secs = (at: number) => Math.max(0, Math.ceil((at - t) / 1000));
    if (this.sim.rain) return { rain: true, changesIn: t < MONSOON_END_MS ? secs(MONSOON_END_MS) : null };
    return { rain: false, changesIn: t < monsoon && t >= monsoon - FORECAST_MS ? secs(monsoon) : null };
  }
  view(c: SimCar, r: Role, t: number): CrewView {
    const s = this.get(c.teamId),
      left = (until: number) => Math.max(0, Math.ceil((until - t) / 1000));
    const stats = s.stats[r];
    const p = puzzle(this.seed, s.id, c.teamId),
      eng = r === 'ENGINEER',
      dec = r === 'DECEIVER',
      cap = r === 'CAPTAIN';
    const packet = s.packet;
    const radar = dec
      ? [...this.sim.cars.values()]
          .filter((x) => x !== c)
          .map((x) => {
            const dx = x.state.x - c.state.x,
              dz = x.state.z - c.state.z;
            return {
              cid: x.cid,
              name: x.name,
              m: Math.round(Math.hypot(dx, dz)),
              angle: Math.atan2(dx, dz) - c.state.heading,
              ...(s.scanUntil > t ? { fuel: Math.round(x.state.fuel), health: Math.round(x.state.health) } : {}),
            };
          })
          .sort((a, b) => a.m - b.m)
          .slice(0, 6)
      : [];
    return {
      heat: Math.round(s.heat),
      battery: Math.floor(s.battery),
      mode: s.mode,
      limited: s.limited,
      course: s.course,
      setup: s.setup,
      fitting: left(s.fitUntil),
      ...(cap || r === 'RACER' ? { roads: this.roads } : {}),
      ...(cap ? { weather: this.forecast(t) } : {}),
      credits: this.squad.credits(c.teamId),
      purchased: s.purchased,
      shield: left(s.shield),
      lock: left(s.lock),
      scan: left(s.scan),
      spoof: left(s.spoof),
      fix: left(s.fix),
      count: s.count,
      call: s.callUntil > t ? s.call : '',
      note: s.noteUntil > t ? s.note : '',
      broadcast: this.broadcastUntil > t ? this.broadcast : '',
      task:
        s.id < 0 || t >= end
          ? null
          : {
              id: s.id,
              left: left(Math.min(end, start + (s.id + 1) * period)),
              drive: s.drive,
              ready: s.ready,
              prompt: eng
                ? p.phrase
                : dec
                  ? 'Find the altered pair. Expected difference ' + (p.offset >= 0 ? '+' : '') + p.offset
                  : cap
                    ? 'Enter Engineer then Deceiver digit.'
                    : '',
              choices: eng ? p.answers : dec ? p.signals : [],
              key: s.ready.includes(r) ? (eng ? p.k : dec ? p.j : '') : '',
              relayed: cap ? (s.sent.includes('ENGINEER') ? p.k : '·') + (s.sent.includes('DECEIVER') ? p.j : '·') : '',
              done: s.done,
            },
      packet:
        (dec || cap) && packet && packet.expires > t
          ? {
              text: packet.text,
              check: dec ? packet.check : undefined,
              remaining: packet.expires - t,
              expires: packet.expires,
            }
          : null,
      radar,
      personal: [1, 4, 9].map((goal, i) => ({ goal, title: titles[r][i]!, value: Math.min(goal, stats) })),
      awards: titles[r].filter((x) => s.redeemed.includes(x)),
    };
  }
}
