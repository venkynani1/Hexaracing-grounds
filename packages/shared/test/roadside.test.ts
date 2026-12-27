import { describe, expect, it } from 'vitest';
import {
  coursePolyline,
  createRng,
  driveEnv,
  edgesNear,
  initialVehicleState,
  nearestEdge,
  NEUTRAL_INPUT,
  onWrongSide,
  ProceduralBuildings,
  RAILING,
  resolveStatic,
  Roadside,
  stationExclusions,
  stepVehicle,
  VEHICLES,
  WRONG_SIDE,
  WrongSideTimer,
  type VehicleState,
} from '../src';
import { chennaiMap } from '../src/map/chennai';

const map = chennaiMap();
const net = map.net;
const ex = stationExclusions(map);
const road = new Roadside(map, 'roadside-test', ex);
const P = VEHICLES.vortex_gt;
const DT = 0.05;
const at = (x: number, z: number, heading: number, v: number): VehicleState => ({ ...initialVehicleState(x, z, heading, 100), vx: Math.sin(heading) * v, vz: Math.cos(heading) * v });
const course = new Set(Object.values(map.courses).flatMap((c) => c.des.map((d) => d >> 1)));

describe('solid roadside on the real map', () => {
  it('puts a divider along most of the course roads that have two sides', () => {
    let total = 0;
    let divided = 0;
    for (const id of course) {
      const e = net.edges[id]!;
      if (!e.oneway || e.cls > 2) continue;
      const a = net.nodes[e.a]!;
      const b = net.nodes[e.b]!;
      const [fx, fz] = [(b.x - a.x) / e.length, (b.z - a.z) / e.length];
      for (let s = 3; s < e.length; s += 6) {
        const [x, z] = [a.x + fx * s, a.z + fz * s];
        total++;
        const found = edgesNear(net, x, z, 26).some((o) =>
          road.dividers(o).some((p) => {
            const [dx, dz] = [(p.ax + p.bx) / 2 - x, (p.az + p.bz) / 2 - z];
            const right = dx * fz - dz * fx;
            return Math.abs(dx * fx + dz * fz) < 4 && right > 0 && right < 20;
          }),
        );
        if (found) divided++;
      }
    }
    expect(divided / total).toBeGreaterThan(0.75);
  });

  it('cannot be driven through: any speed, any angle', () => {
    const rng = createRng('ram', 'divider');
    let hits = 0;
    for (const id of course)
      for (const p of road.dividers(id)) {
        if (rng.next() > 0.15) continue;
        const len = Math.hypot(p.bx - p.ax, p.bz - p.az);
        const along = Math.atan2(p.bx - p.ax, p.bz - p.az);
        const [mx, mz] = [(p.ax + p.bx) / 2, (p.az + p.bz) / 2];
        const [nx, nz] = [Math.cos(along), -Math.sin(along)];
        // aim at the middle of this piece from its right, between 15 and 90 degrees
        const angle = along - (0.26 + rng.next() * 1.3);
        const v = 8 + rng.next() * 60;
        const back = (p.half + 2.6) / Math.abs(Math.sin(angle) * nx + Math.cos(angle) * nz);
        let s = at(mx - Math.sin(angle) * back, mz - Math.cos(angle) * back, angle, v);
        if (len < 2) continue;
        for (let k = 0; k < 12; k++) {
          s = { ...s, x: s.x + s.vx * DT, z: s.z + s.vz * DT };
          const h = road.collide(s, P, DT);
          if (h.impact > 0) hits++;
          s = h.state;
          const side = (s.x - mx) * nx + (s.z - mz) * nz;
          const off = (s.x - mx) * Math.sin(along) + (s.z - mz) * Math.cos(along);
          if (Math.abs(off) < len / 2) expect(side, `divider of road ${id} at ${v.toFixed(0)} m/s`).toBeGreaterThan(0);
        }
      }
    expect(hits).toBeGreaterThan(500);
  });

  it('leaves the driving line of all seven courses clear', () => {
    let points = 0;
    let blocked = 0;
    for (const c of Object.values(map.courses)) {
      const pts = coursePolyline(net, c.des);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [p, q] = [pts[i]!, pts[i + 1]!];
        const s = at(p.x, p.z, Math.atan2(q.x - p.x, q.z - p.z), 0);
        const out = road.collide(s, P, DT).state;
        points++;
        if (Math.hypot(out.x - s.x, out.z - s.z) > 0.3) blocked++;
      }
      for (const st of map.starts.filter((v) => v.code === c.start)) for (const g of st.spawn) {
          const s = at(g.x, g.z, g.heading, 0);
          expect(road.collide(s, P, DT).state, `start grid ${st.code}`).toBe(s);
        }
    }
    expect(blocked / points).toBeLessThan(0.001);
  });

  it('keeps a reckless driver on the street and out from behind the buildings', () => {
    const buildings = new ProceduralBuildings(net, 'roadside-test', ex);
    const rng = createRng('reckless', 'drive');
    for (const c of Object.values(map.courses)) {
      const pts = coursePolyline(net, c.des);
      for (let run = 0; run < 12; run++) {
        const i = Math.floor(rng.next() * (pts.length - 2));
        let s = at(pts[i]!.x, pts[i]!.z, rng.next() * Math.PI * 2, 20);
        let steer = 0;
        for (let k = 0; k < 400; k++) {
          if (k % 20 === 0) steer = rng.next() * 2 - 1;
          s = stepVehicle(s, { ...NEUTRAL_INPUT, throttle: 1, steer, nitro: true }, P, driveEnv(true, false), DT);
          s = resolveStatic(s, buildings.near(s.x, s.z, 40), net.bounds).state;
          s = road.collide(s, P, DT).state;
          if (ex.some((o) => !('site' in o) && Math.hypot(o.x - s.x, o.z - s.z) < o.r + 3)) continue;
          expect(nearestEdge(net, s.x, s.z).clearance).toBeLessThan(RAILING);
        }
      }
    }
  });

  it('stops a car at a street light and keeps every pole off the road', () => {
    let tried = 0;
    for (const id of course) {
      for (const p of [...road.furniture(id).lamps, ...road.furniture(id).signs]) expect(nearestEdge(net, p.x, p.z).clearance).toBeGreaterThan(0);
      const p = road.furniture(id).lamps[0];
      if (!p || tried >= 40) continue;
      const e = net.edges[id]!;
      const heading = Math.atan2(net.nodes[e.b]!.x - net.nodes[e.a]!.x, net.nodes[e.b]!.z - net.nodes[e.a]!.z);
      let s = at(p.x - Math.sin(heading) * 3, p.z - Math.cos(heading) * 3, heading, 25);
      s = { ...s, x: s.x + s.vx * DT, z: s.z + s.vz * DT };
      const h = road.collide(s, P, DT);
      if (h.impact < 20) continue; // a shelter or a neighbouring pole was in the way
      tried++;
      expect(h.state.vx * Math.sin(heading) + h.state.vz * Math.cos(heading)).toBeLessThan(0);
      expect(h.state.health).toBeLessThan(s.health);
    }
    expect(tried).toBeGreaterThan(20);
  });

  it('is the same for everyone who builds it from the same seed', () => {
    const again = new Roadside(map, 'roadside-test', ex);
    for (const id of [...course].slice(0, 200)) {
      expect(again.furniture(id)).toEqual(road.furniture(id));
      expect(again.dividers(id)).toEqual(road.dividers(id));
    }
  });
});

describe('driving on the wrong side', () => {
  const e = net.edges.find((r) => !r.oneway && r.length > 150 && r.cls === 3)!;
  const a = net.nodes[e.a]!;
  const b = net.nodes[e.b]!;
  const [fx, fz] = [(b.x - a.x) / e.length, (b.z - a.z) / e.length];
  const heading = Math.atan2(fx, fz);
  /** metres left of the centre line */
  const on = (left: number, v = 12) => at((a.x + b.x) / 2 - fz * left, (a.z + b.z) / 2 + fx * left, heading, v);

  it('knows left from right', () => {
    expect(onWrongSide(net, on(1.75))).toBe(false);
    expect(onWrongSide(net, on(-1.75))).toBe(true);
    expect(onWrongSide(net, { ...on(1.75), heading: heading + Math.PI, vx: -fx * 12, vz: -fz * 12 })).toBe(true);
    expect(onWrongSide(net, on(-1.75, 2))).toBe(false);
  });

  it('allows an overtake, warns, then gives a penalty and repeats it', () => {
    const t = new WrongSideTimer();
    for (let ms = 0; ms < WRONG_SIDE.graceMs - 100; ms += 50) expect(t.step(true, 50)).toBe(false);
    expect(t.warning).toBe(1);
    for (let ms = 0; ms < 2_000; ms += 50) t.step(false, 50);
    expect(t.warning).toBeNull();
    let penalties = 0;
    for (let ms = 0; ms < WRONG_SIDE.graceMs + WRONG_SIDE.repeatMs; ms += 50) if (t.step(true, 50)) penalties++;
    expect(penalties).toBe(2);
    expect(t.warning).toBe(0);
  });
});
