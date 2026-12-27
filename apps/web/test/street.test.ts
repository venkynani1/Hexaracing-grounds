import { describe, expect, it, vi } from 'vitest';
import { NullEngine, Scene, Texture, VertexBuffer, type Mesh } from '@babylonjs/core';
import { busStopAt, nearestEdge, ProceduralBuildings, sheltersOn, stationExclusions, Walkers } from '@redline/shared';
import { chennaiMap } from '@redline/shared/map/chennai';
import { Geo } from '../src/game/render/geo';

// The picture sheet needs a browser canvas; the geometry does not.
vi.mock('../src/game/render/street/atlas', async (real) => ({ ...(await real<object>()), streetAtlas: (scene: Scene) => ({ day: new Texture(null, scene), night: new Texture(null, scene) }) }));
const { StreetBuilder } = await import('../src/game/render/street/build');
const { People } = await import('../src/game/render/street/people');
const { districtAt, frontageOf } = await import('../src/game/render/street/plan');
const { BOARD, SHOPS } = await import('../src/game/render/street/atlas');

const map = chennaiMap();
const net = map.net;
const buildings = new ProceduralBuildings(net, 'street-test', stationExclusions(map));
const scene = new Scene(new NullEngine());
const CELL = 400;

/** 400 m cells around the start places: old city, residential and IT corridor. */
const cells = map.starts.slice(0, 5).map((s) => [Math.floor(s.x / CELL), Math.floor(s.z / CELL)] as const);
const contents = (cx: number, cz: number) => {
  const list = [0, 1].flatMap((i) => [0, 1].flatMap((j) => buildings.cell(cx * 2 + i, cz * 2 + j)));
  const edges = net.edges.filter((e) => {
    const [a, b] = [net.nodes[e.a]!, net.nodes[e.b]!];
    return Math.floor((a.x + b.x) / 2 / CELL) === cx && Math.floor((a.z + b.z) / 2 / CELL) === cz;
  });
  return { list, edges: edges.map((e) => e.id) };
};

describe('Chennai streets', () => {
  const street = new StreetBuilder(scene, net, map.areas, 'street-test', false);

  it('builds shops, walls and stalls without standing anything on a carriageway', () => {
    let vertices = 0;
    let onRoad = 0;
    let people = 0;
    for (const [cx, cz] of cells) {
      const { list, edges } = contents(cx, cz);
      const paving = new Geo();
      const c = street.build(`${cx},${cz}`, list, edges, paving);
      const check = (x: number, y: number, z: number) => {
        vertices++;
        if (y < 5 && nearestEdge(net, x, z, 40).clearance < 0.2) onRoad++;
      };
      for (const m of [...c.fronts.map((f) => f.mesh), ...c.near.filter((q) => q.name.startsWith('street-small'))] as Mesh[]) {
        const p = m?.getVerticesData(VertexBuffer.PositionKind) ?? [];
        for (let i = 0; i < p.length; i += 12) check(p[i]!, p[i + 1]!, p[i + 2]!);
      }
      for (let i = 0; i < paving.pos.length; i += 3) check(paving.pos[i]!, 0, paving.pos[i + 2]!);
      for (const s of c.spots) people++, check(s.x, 0, s.z);
    }
    expect(vertices).toBeGreaterThan(10_000);
    expect(people).toBeGreaterThan(50);
    expect(onRoad).toBe(0);
  }, 60_000);

  it('draws the same street every time from the same seed', () => {
    const [cx, cz] = cells[0]!;
    const { list, edges } = contents(cx, cz);
    const run = () => street.build('again', list, edges, new Geo()).fronts.map((f) => [...f.mesh.getVerticesData(VertexBuffer.PositionKind)!]);
    expect(run()).toEqual(run());
  });

  it('turns shopfronts to the road they stand on', () => {
    let n = 0;
    for (const [cx, cz] of cells)
      for (const b of contents(cx, cz).list) {
        const f = b.tone >= 0 && frontageOf(net, b);
        if (!f) continue;
        n++;
        const out = (d: number) => nearestEdge(net, f.x + Math.sin(f.yaw) * d, f.z + Math.cos(f.yaw) * d, 60).clearance;
        expect(out(4)).toBeLessThan(out(0));
        expect(Math.abs(out(9))).toBeLessThan(1.2);
      }
    expect(n).toBeGreaterThan(40);
  });

  it('puts bus shelters exactly where the traffic stops its buses', () => {
    let n = 0;
    for (const e of net.edges) {
      if (e.cls < 1 || e.cls > 4) continue;
      const stops = [0, 1].map((back) => busStopAt(net, e.id * 2 + back)).filter((s) => s !== null);
      const got = sheltersOn(net, e.id);
      expect(got.length).toBeLessThanOrEqual(stops.length);
      for (const q of got) {
        n++;
        const near = nearestEdge(net, q.x, q.z, 60);
        expect(near.clearance).toBeGreaterThan(1.5);
        const a = net.nodes[e.a]!;
        const b = net.nodes[e.b]!;
        const s = ((q.x - a.x) * (b.x - a.x) + (q.z - a.z) * (b.z - a.z)) / e.length;
        expect(stops.some((d) => Math.abs(d! - s) < 0.1 || Math.abs(e.length - d! - s) < 0.1)).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(100);
  }, 60_000);

  it('gives each part of the city its own character', () => {
    const at = (name: string) => {
      const a = map.areas!.areas.find((q) => q.name === name)!;
      return districtAt(map.areas, a.x, a.z).id;
    };
    expect(at('Sowcarpet')).toBe('market');
    expect(at('Triplicane')).toBe('old');
    expect(at('Besant Nagar')).toBe('coast');
    expect(at('Sholinganallur')).toBe('it');
    expect(at('Kelambakkam')).toBe('outskirts');
  });

  it('writes every shop board in Tamil first, with English below', () => {
    expect(BOARD).toHaveLength(SHOPS.length);
    for (const [ta, en] of SHOPS) {
      expect(ta).toMatch(/^[\u0B80-\u0BFF ]+$/);
      expect(en).toMatch(/^[A-Z· &]+$/);
    }
  });

  it('keeps people off the road, and lets them step back from a car on the footpath', () => {
    const walkers = new Walkers(net, map.areas, 'street-test');
    const people = new People(scene, net, walkers, 60);
    let seen = 0;
    for (const s of map.starts.slice(0, 5)) {
      for (const id of net.edges.filter((e) => Math.hypot(net.nodes[e.a]!.x - s.x, net.nodes[e.a]!.z - s.z) < 600).map((e) => e.id))
        for (const w of walkers.walksOn(id))
          for (const d of [w.from, w.from + w.len / 2, w.from + w.len]) {
            seen++;
            expect(nearestEdge(net, w.ax + w.fx * d - w.fz * w.off, w.az + w.fz * d + w.fx * w.off, 60).clearance).toBeGreaterThan(0.3);
          }
    }
    expect(seen).toBeGreaterThan(100);
    const spot = { x: 10, y: 0.12, z: 10, yaw: 0 };
    people.update(10, 10, 10.5, 10, 0, 0, () => [[spot]]);
    const m = people.meshes[0]!.thinInstanceGetWorldMatrices()[0]!;
    expect(Math.hypot(m.m[12]! - 10.5, m.m[14]! - 10)).toBeGreaterThan(3);
  });
});
