import { describe, expect, it } from 'vitest';
import { ACCIDENT, edgesNear, initialVehicleState, nearestEdge, layoutCrossings, SIGNAL_CYCLE_MS, signalGroup, signalState, Walkers, type VehicleState } from '../src';
import { chennaiMap } from '../src/map/chennai';

const map = chennaiMap();
const net = map.net;
const SEED = 'walkers-test';
const people = new Walkers(net, map.areas, SEED);
const lights = [...layoutCrossings(net).values()].flat();
const crossings = lights.filter((a) => people.crossesOn(a.edge).length);
const at = (x: number, z: number, heading: number, v: number): VehicleState => ({ ...initialVehicleState(x, z, heading, 100), vx: Math.sin(heading) * v, vz: Math.cos(heading) * v });

describe('people a car can hit', () => {
  it('cross the road only while its signal is red, and are off it before green', () => {
    expect(crossings.length).toBeGreaterThan(20);
    let out = 0;
    for (const a of crossings) {
      const axis = signalGroup(net, a.node, a.heading);
      for (const c of people.crossesOn(a.edge))
        for (let ms = 0; ms < 2 * SIGNAL_CYCLE_MS; ms += 500) {
          const p = people.crossAt(c, ms);
          if (nearestEdge(net, p.x, p.z, 40).clearance > 0) continue;
          out++;
          // Red now, for the two seconds before (cars that passed on amber are gone) and for the next two.
          for (const d of [-2000, 0, 2000]) expect(signalState(a.node, axis, ms + d + 2 * SIGNAL_CYCLE_MS, SEED)).toBe('R');
        }
    }
    expect(out).toBeGreaterThan(500);
  });

  it('get all the way over and back', () => {
    for (const a of crossings)
      for (const c of people.crossesOn(a.edge)) {
        const seen = Array.from({ length: 96 * 2 }, (_, i) => people.crossAt(c, i * 500)).map((p) => (p.x - c.x) * c.dx + (p.z - c.z) * c.dz);
        expect(Math.min(...seen)).toBeCloseTo(0, 5);
        expect(Math.max(...seen)).toBeCloseTo(c.len, 5);
      }
  });

  it('are otherwise clear of every lane on the race routes', () => {
    let seen = 0;
    for (const id of new Set(Object.values(map.courses).flatMap((c) => c.des.map((d) => d >> 1))))
      for (const w of people.walksOn(id))
        for (let ms = 0; ms < 120_000; ms += 9_000) {
          const p = people.walkAt(w, ms);
          seen++;
          expect(nearestEdge(net, p.x, p.z, 40).clearance).toBeGreaterThan(0.3);
        }
    expect(seen).toBeGreaterThan(10_000);
  });

  it('are hit by a moving car on top of them, not by one passing in its lane or crawling', () => {
    const id = net.edges.findIndex((e) => people.walksOn(e.id).length > 2);
    const w = people.walksOn(id)[0]!;
    const p = people.walkAt(w, 1000);
    const heading = Math.atan2(w.fx, w.fz);
    expect(people.struck(at(p.x, p.z, heading, 10), 1000)).toBe(true);
    expect(people.struck(at(p.x, p.z, heading, ACCIDENT.minSpeed - 0.5), 1000)).toBe(false);
    const lane = Math.sign(w.off) * 1.75;
    expect(people.struck(at(w.ax + w.fx * w.from - w.fz * lane, w.az + w.fz * w.from + w.fx * lane, heading, 20), 1000)).toBe(false);
  });

  it('never catch out a driver who keeps to the lanes and stops at red', () => {
    let steps = 0;
    for (const course of Object.values(map.courses))
      for (const de of course.des) {
        const e = net.edges[de >> 1]!;
        const [a, b] = de & 1 ? [net.nodes[e.b]!, net.nodes[e.a]!] : [net.nodes[e.a]!, net.nodes[e.b]!];
        const [fx, fz] = [(b.x - a.x) / e.length, (b.z - a.z) / e.length];
        const light = crossings.find((c) => c.edge === e.id);
        for (let k = 0; k < e.lanes; k++) {
          const off = e.oneway ? (k + 0.5 - e.lanes / 2) * net.laneWidth : (k + 0.5) * net.laneWidth;
          for (let d = 2; d < e.length; d += 4)
            for (const ms of [0, 17_000, 41_000, 66_000]) {
              if (light && signalState(light.node, signalGroup(net, light.node, light.heading), ms, SEED) === 'R') continue;
              steps++;
              const [x, z] = [a.x + fx * d - fz * off, a.z + fz * d + fx * off];
              // Other roads' crossings nearby hold their own traffic at red; this car is not on them.
              if (people.struck(at(x, z, Math.atan2(fx, fz), 14), ms)) throw new Error(`edge ${e.id} at ${d.toFixed(0)} m, lane ${k}, ${ms} ms; near ${edgesNear(net, x, z, 8)}`);
            }
        }
      }
    expect(steps).toBeGreaterThan(50_000);
  });
});
