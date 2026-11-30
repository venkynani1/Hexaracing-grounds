/**
 * Coimbatore edition: OSM-derived map, verified start locations, route normalisation, and isolation from Chennai.
 * Mirrors the M5 Chennai acceptance tests on the second city.
 */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { startLocations, vehicleCheckpoints, worldMetadata } from '@redline/db';
import { BALANCE, NEUTRAL_INPUT, cityLabels, coursePolyline, driveReference, gateLayout, isOnRoad, nearestEdge } from '@redline/shared';
import { chennaiMap } from '@redline/shared/map/chennai';
import { coimbatoreMap } from '@redline/shared/map/coimbatore';
import { inflateSync } from 'node:zlib';
import { loadConfig } from '../src/config';
import { OFFER_LETTER_DISCLAIMER, buildOfferLetterPdf } from '../src/gate/letters';
import { buildServer } from '../src/app';
import { HOST_KEY, fullSquad, get, makeServer, post } from './helpers';

const map = coimbatoreMap();
const net = map.net;
const deFrom = (de: number) => (de & 1 ? net.edges[de >> 1]!.b : net.edges[de >> 1]!.a);
const deTo = (de: number) => (de & 1 ? net.edges[de >> 1]!.a : net.edges[de >> 1]!.b);
const haversineKm = (a: number, b: number, c: number, d: number) => {
  const R = 6371.0088;
  const r = Math.PI / 180;
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const STARTS = ['gandhipuram', 'coimbatore_junction', 'airport', 'ukkadam', 'thudiyalur', 'sulur', 'mettupalayam'];

describe('Coimbatore: map graph', () => {
  it('is a real OSM-derived Coimbatore graph with attribution, anchored on the India Land campus', () => {
    expect(map.id).toBe('coimbatore');
    expect(map.version).toMatch(/^coimbatore-osm-/);
    expect(net.nodes.length).toBeGreaterThan(10_000);
    expect(map.attribution).toMatch(/OpenStreetMap contributors/);
    expect(map.attribution).toMatch(/ODbL/);
    expect(map.anchor.osm).toBe('w171990123'); // OSM way "KGISL India Land" (India Land Tech Park / CHIL SEZ)
    expect(map.anchor.lat).toBeCloseTo(11.103, 2);
    expect(map.anchor.lon).toBeCloseTo(76.988, 2);
    expect(map.scale).toBeGreaterThan(0.5);
    expect(map.scale).toBeLessThanOrEqual(1);
    expect(cityLabels(map.id).city).toBe('Coimbatore');
  });

  it('every start location reaches the Hexaware gate and back (one-way rules respected)', () => {
    const reach = (from: number) => {
      const seen = new Uint8Array(net.nodes.length);
      const q = [from];
      seen[from] = 1;
      while (q.length) {
        const v = q.pop()!;
        for (const de of net.out[v]!) {
          const w = deTo(de);
          if (!seen[w]) (seen[w] = 1), q.push(w);
        }
      }
      return seen;
    };
    const enabled = map.starts.filter((s) => s.verified);
    expect(enabled.map((s) => s.code).sort()).toEqual([...STARTS].sort());
    for (const s of enabled) expect(reach(s.node)[map.destination.node], s.code).toBe(1);
    const back = reach(map.destination.node);
    for (const s of enabled) expect(back[s.node], s.code).toBe(1);
  });

  it('each course is a contiguous legal drive from its start to the gate', () => {
    for (const s of map.starts) {
      const c = map.courses[s.code]!;
      expect(deFrom(c.des[0]!)).toBe(s.node);
      expect(deTo(c.des.at(-1)!)).toBe(map.destination.node);
      for (let i = 1; i < c.des.length; i++) expect(deFrom(c.des[i]!)).toBe(deTo(c.des[i - 1]!));
      for (const de of c.des) if (de & 1) expect(net.edges[de >> 1]!.oneway, `${s.code} drives a one-way road backwards`).toBe(false);
    }
  });

  it('start coordinates come from OSM, lie within 60 km of the gate, and spawn grids are on real road', () => {
    for (const s of map.starts) {
      expect(s.verified).toBe(true);
      expect(s.osm).toMatch(/^[nw]\d+$/);
      expect(haversineKm(s.lat!, s.lon!, map.destination.lat, map.destination.lon)).toBeLessThan(60);
      expect(s.spawn.length).toBeGreaterThanOrEqual(6);
      for (const p of s.spawn) expect(isOnRoad(net, p.x, p.z), `${s.code} spawn off-road`).toBe(true);
      for (let i = 0; i < s.spawn.length; i++)
        for (let j = i + 1; j < s.spawn.length; j++) expect(Math.hypot(s.spawn[i]!.x - s.spawn[j]!.x, s.spawn[i]!.z - s.spawn[j]!.z)).toBeGreaterThan(4.5);
    }
    // 7 starts × 6 slots ≥ 30 squads
    expect(map.starts.length * map.maxSquadsPerStart).toBeGreaterThanOrEqual(BALANCE.maxSquads);
  });

  it('gate lot has 30 bays, the convoy path is on real road, and every course has two service stations', () => {
    const g = gateLayout(map);
    expect(g.spots).toHaveLength(30);
    for (const p of g.convoyPath) expect(nearestEdge(net, p.x, p.z, 60).clearance, 'convoy path off-road').toBeLessThan(1);
    expect(map.stations.length).toBeGreaterThanOrEqual(2);
    for (const st of map.stations) expect(st.bays).toHaveLength(4);
    for (const s of map.starts) {
      const pts = coursePolyline(net, map.courses[s.code]!.des, 10);
      const near = map.stations.filter((st) => pts.some((p) => Math.hypot(p.x - st.x, p.z - st.z) < 700 * map.scale));
      expect(near.length, `${s.code} stations`).toBeGreaterThanOrEqual(2);
    }
  });

  it('has real area names and signs for this exact graph, with the Coimbatore destination label', () => {
    expect(map.areas!.areas.length).toBeGreaterThan(40);
    const at = (code: string) => {
      const s = map.starts.find((x) => x.code === code)!;
      return map.areas!.at(s.x, s.z)?.name;
    };
    expect(at('gandhipuram')).toMatch(/Gandhipuram|Ram Nagar|Tatabad|Siddhapudur/);
    expect(at('thudiyalur')).toMatch(/Thudiyalur/);
    expect(at('ukkadam')).toMatch(/Ukkadam|Town Hall/);
    for (const [id, c] of Object.entries(map.courses)) {
      const signs = map.signs!.filter((s) => s.course === id);
      expect(signs.filter((s) => s.kind === 'place').length, id).toBeGreaterThanOrEqual(5);
      const dir = signs.filter((s) => s.kind === 'direction');
      expect(dir.length, id).toBeGreaterThanOrEqual(c.checkpoints.length - 1);
      for (const s of dir) expect(s.title).toMatch(/^Hexaware · India Land {2}/);
      for (const s of signs) expect(s.title).not.toMatch(/Siruseri|Chennai/);
      for (const s of signs) expect(nearestEdge(net, s.x, s.z, 60).clearance, `${id} ${s.title}`).toBeGreaterThan(1.5);
    }
  });
});

describe('Coimbatore: route normalisation', () => {
  it('reference-car time for every course is within ±10% of the same target as Chennai', () => {
    const T = BALANCE.courseTargetS;
    const times: Record<string, number> = {};
    for (const s of map.starts) {
      const c = map.courses[s.code]!;
      const r = driveReference(net, c.des);
      expect(r.completed).toBe(true);
      times[s.code] = r.timeS;
      expect(Math.abs(r.timeS - T) / T, `${s.code}: ${(r.timeS / 60).toFixed(1)} min`).toBeLessThanOrEqual(BALANCE.courseTolerance);
      if (c.naturalTimeS < T * 0.95) expect(c.via.length).toBeGreaterThan(0);
      expect(c.refTimeS).toBeGreaterThanOrEqual(c.naturalTimeS - 1);
    }
    const v = Object.values(times);
    console.log(`[CBE] course reference times (min): ${Object.entries(times).map(([k, t]) => `${k} ${(t / 60).toFixed(1)}`).join(', ')}`);
    expect(Math.max(...v) / Math.min(...v)).toBeLessThan(1.2);
  }, 60_000);

  it('10 checkpoints per course at equal fractions of reference time, in order, last at the gate', () => {
    for (const s of map.starts) {
      const c = map.courses[s.code]!;
      expect(c.checkpoints).toHaveLength(BALANCE.checkpointsPerCourse);
      const pts = coursePolyline(net, c.des);
      // course distance of each checkpoint: nearest polyline point AFTER the previous checkpoint (courses may cross themselves)
      let from = 0;
      const ds = c.checkpoints.map((cp) => {
        let best = { d: 0, e: Infinity };
        for (const p of pts) if (p.d >= from && Math.hypot(p.x - cp.x, p.z - cp.z) < best.e) best = { d: p.d, e: Math.hypot(p.x - cp.x, p.z - cp.z) };
        from = best.d;
        return best.d;
      });
      for (let i = 1; i < ds.length; i++) expect(ds[i]!).toBeGreaterThan(ds[i - 1]!);
      const last = c.checkpoints.at(-1)!;
      const gate = net.nodes[map.destination.node]!;
      expect(Math.hypot(last.x - gate.x, last.z - gate.z)).toBeLessThan(30);
      // The gate node is the road access to the India Land campus (< 1.5 km real from the campus centroid).
      expect(Math.hypot(gate.x - map.destination.x, gate.z - map.destination.z) / map.scale).toBeLessThan(1500);
      const r = driveReference(net, c.des, { splitAtM: ds });
      for (let k = 0; k < ds.length - 1; k++) expect(Math.abs(r.splits[k]! / r.timeS - c.checkpoints[k]!.frac), `${s.code} cp${k + 1}`).toBeLessThan(0.03);
    }
  }, 60_000);
});

describe('Coimbatore: server', () => {
  it('runs the one world on the Coimbatore map: DB sync, Captain pick, spawn, checkpoints, Chennai codes refused', async () => {
    const s = await makeServer({ map: 'coimbatore', trafficCount: 50, releaseAtMs: 0, countdownMs: 0 }, { manualClock: true });
    try {
      expect((await get(s, '/api/event')).body.map).toBe('coimbatore');
      const rows = await s.db.db.select().from(startLocations);
      for (const st of map.starts) {
        const r = rows.find((x) => x.code === st.code)!;
        expect(r.enabled).toBe(true);
        expect(r.verifiedAt).toBeInstanceOf(Date);
        expect(r.lat).toBeCloseTo(st.lat!, 6);
      }
      const [meta] = await s.db.db.select().from(worldMetadata).where(eq(worldMetadata.eventId, s.eventId));
      expect(meta!.mapVersion).toBe(map.version);
      expect(meta!.anchorLat).toBeCloseTo(map.anchor.lat, 5);

      const list = (await get(s, '/api/start-locations')).body as { code: string; selectable: boolean }[];
      expect(list.map((x) => x.code).sort()).toEqual([...STARTS].sort());
      expect(list.every((x) => x.selectable)).toBe(true);

      const sq = await fullSquad(s, 'Kovai Racers');
      const cap = { authorization: `Bearer ${sq.captain.sessionToken}` };
      // A Chennai location that exists and is enabled in the shared catalogue is still not selectable here.
      const guindy = chennaiMap().starts.find((x) => x.code === 'guindy')!;
      await s.db.db
        .insert(startLocations)
        .values({ code: 'guindy', name: 'Guindy', lat: guindy.lat, lon: guindy.lon, enabled: true, verifiedAt: new Date() })
        .onConflictDoUpdate({ target: startLocations.code, set: { enabled: true, verifiedAt: new Date() } });
      expect((await post(s, '/api/team/start-location', { code: 'guindy' }, cap)).body.error).toBe('START_DISABLED');
      expect((await post(s, '/api/team/start-location', { code: 'gandhipuram' }, cap)).status).toBe(200);

      expect((await post(s, '/api/host/start', {}, { 'x-host-key': HOST_KEY })).status).toBe(200);
      await s.room.tick();
      const car = s.room.sim.cars.get(sq.captain.teamId)!;
      expect(car.course).toBe('gandhipuram');
      const start = map.starts.find((x) => x.code === 'gandhipuram')!;
      expect(start.spawn.some((p) => Math.hypot(p.x - car.state.x, p.z - car.state.z) < 0.01)).toBe(true);

      const course = map.courses.gandhipuram!;
      let seq = 0;
      const stepAt = (x: number, z: number) => {
        car.state = { ...car.state, x, z, vx: 0, vz: 0 };
        s.room.sim.pushInput(car.teamId, ++seq, NEUTRAL_INPUT);
        s.room.worldLoop(1);
      };
      stepAt(course.checkpoints[0]!.x, course.checkpoints[0]!.z);
      stepAt(course.checkpoints[1]!.x, course.checkpoints[1]!.z);
      expect(car.nextCp).toBe(2);
      await new Promise((r) => setTimeout(r, 100));
      const cps = await s.db.db.select().from(vehicleCheckpoints).where(eq(vehicleCheckpoints.teamId, car.teamId));
      expect(cps.map((r) => r.checkpointId).sort()).toEqual(['gandhipuram-cp1', 'gandhipuram-cp2']);
    } finally {
      await s.dispose();
    }
  }, 90_000);

  it('a Coimbatore server leaves Chennai start locations untouched, and a wrong MAP never moves an event to another city', async () => {
    const s = await makeServer({ map: 'chennai', trafficCount: 0 });
    try {
      // Second server on the SAME database, Coimbatore map, its own event.
      const cbe = await buildServer({ config: { ...s.config, map: 'coimbatore', eventName: `${s.config.eventName}-cbe` }, db: s.db, runDirector: false });
      try {
        const rows = await s.db.db.select().from(startLocations);
        for (const st of chennaiMap().starts) expect(rows.find((r) => r.code === st.code)!.enabled, st.code).toBe(true);
        for (const st of map.starts) expect(rows.find((r) => r.code === st.code)!.enabled, st.code).toBe(true);
        // each server only lists its own city
        expect(((await get(s, '/api/start-locations')).body as { code: string }[]).some((x) => x.code === 'gandhipuram')).toBe(false);
        expect(((await get(cbe, '/api/start-locations')).body as { code: string }[]).some((x) => x.code === 'guindy')).toBe(false);
      } finally {
        await cbe.close();
      }
      // Restarting the Chennai event with MAP=coimbatore keeps it on Chennai: the stored city wins over the env default.
      await s.close();
      const again = await buildServer({ config: { ...s.config, map: 'coimbatore' }, db: s.db, runDirector: false });
      try {
        expect((await get(again, '/api/event')).body.map).toBe('chennai');
      } finally {
        await again.close();
      }
    } finally {
      await s.dispose();
    }
  }, 90_000);

  it('MAP accepts chennai / coimbatore / test and rejects anything else', () => {
    const base = { NODE_ENV: 'test', HOST_ADMIN_KEY: 'k', SESSION_SECRET: 'x'.repeat(40) };
    expect(loadConfig({ ...base }).map).toBe('chennai');
    expect(loadConfig({ ...base, MAP: 'coimbatore' }).map).toBe('coimbatore');
    expect(loadConfig({ ...base, MAP: 'coimbatore' }).trafficCount).toBe(BALANCE.trafficAgentsCoimbatore);
    expect(loadConfig({ ...base, MAP: 'test' }).map).toBe('test');
    expect(() => loadConfig({ ...base, MAP: 'kovai' })).toThrow(/MAP must be/);
  });

  it('offer letters name the Coimbatore campus (never Siruseri) and keep the exact disclaimer', async () => {
    const pdf = Buffer.from(
      await buildOfferLetterPdf({ participant: 'Test Player', team: 'Kovai Racers', role: 'Captain', vehicle: 'Vortex GT', achievement: 'Arrived', finalScore: 512, arrivalStatus: 'Arrived at the gate', eventName: 'CBE', date: '2026-12-01', campus: cityLabels('coimbatore').campus }),
    );
    const raw = pdf.toString('latin1');
    let text = '';
    for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      let body = Buffer.from(m[1]!, 'latin1');
      try {
        body = inflateSync(body);
      } catch {
        /* not compressed */
      }
      for (const t of body.toString('latin1').matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) text += [...Buffer.from(t[1]!, 'hex')].map((b) => (b === 0x97 ? '—' : String.fromCharCode(b))).join('') + '\n';
    }
    expect(text).toContain(OFFER_LETTER_DISCLAIMER);
    expect(text).toContain('in India Land Tech Park, Coimbatore.');
    expect(text).not.toMatch(/Siruseri|Chennai/);
  });
});

describe('Host chooses the city before START', () => {
  const H = { 'x-host-key': HOST_KEY };
  it('lists the options, saves the choice, clears old start picks, rebuilds on the chosen map, and locks at START', async () => {
    let restarts = 0;
    const base = await makeServer({ map: 'chennai', trafficCount: 0, releaseAtMs: 0, countdownMs: 0 });
    await base.close();
    const boot = () => buildServer({ config: base.config, db: base.db, runDirector: false, restart: () => void restarts++ });
    let s = await boot();
    try {
      expect((await get(s, '/api/host/city')).status).toBe(401);
      const before = (await get(s, '/api/host/city', H)).body;
      expect(before.city).toBe('chennai');
      expect(before.canChange).toBe(true);
      expect(before.options.map((o: { id: string }) => o.id)).toEqual(['chennai', 'coimbatore']);

      const sq = await fullSquad(s, 'Movers');
      const cap = { authorization: `Bearer ${sq.captain.sessionToken}` };
      expect((await post(s, '/api/team/start-location', { code: 'guindy' }, cap)).status).toBe(200);

      expect((await post(s, '/api/host/city', { city: 'coimbatore' })).status).toBe(401);
      expect((await post(s, '/api/host/city', { city: 'madurai' }, H)).body.error).toBe('INVALID_CITY');
      expect((await post(s, '/api/host/city', { city: 'chennai' }, H)).body.changed).toBe(false);
      const res = await post(s, '/api/host/city', { city: 'coimbatore' }, H);
      expect(res.body).toMatchObject({ ok: true, city: 'coimbatore', changed: true, restarting: true });
      await new Promise((r) => setTimeout(r, 400));
      expect(restarts).toBe(1);

      // what the restart callback does in index.ts: close and build again — the stored choice decides the map
      await s.close();
      s = await boot();
      expect((await get(s, '/api/event')).body.map).toBe('coimbatore');
      expect((await get(s, '/api/host/city', H)).body.city).toBe('coimbatore');
      const list = (await get(s, '/api/start-locations')).body as { code: string; taken: number }[];
      expect(list.map((x) => x.code).sort()).toEqual([...STARTS].sort());
      expect(list.every((x) => x.taken === 0)).toBe(true); // the Chennai pick was cleared
      // same squad, same session: the Captain picks a Coimbatore start
      expect((await post(s, '/api/team/start-location', { code: 'guindy' }, cap)).body.error).toBe('START_DISABLED');
      expect((await post(s, '/api/team/start-location', { code: 'sulur' }, cap)).status).toBe(200);

      // START locks the city
      expect((await post(s, '/api/host/start', {}, H)).status).toBe(200);
      expect((await post(s, '/api/host/city', { city: 'chennai' }, H)).body.error).toBe('EVENT_STARTED');
      expect((await get(s, '/api/host/city', H)).body.canChange).toBe(false);
      await s.room.tick();
      expect(s.room.sim.cars.get(sq.captain.teamId)!.course).toBe('sulur');
    } finally {
      await s.close();
      await base.db.close();
    }
  }, 90_000);
});

