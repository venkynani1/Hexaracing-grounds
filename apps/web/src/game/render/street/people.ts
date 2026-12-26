/**
 * People on the footpaths and around stalls, shops and bus stops. Three instanced meshes (clothes, skin, leg); walkers follow
 * the footpath on a schedule that depends only on the map and the clock, and everyone steps back from a car that
 * mounts the kerb. Visual only: nobody can be hit.
 */
import { PBRMaterial, type Mesh, type Scene } from '@babylonjs/core';
import { createRng, edgesNear, nearestEdge, type AreaIndex, type RoadNetwork } from '@redline/shared';
import { Geo } from '../geo';
import { hex, Kit, type Rgb } from './kit';
import { districtAt } from './plan';
import type { Spot } from './build';

const HIP = 0.86;
const SKIN = hex('#7a4a2e');
const HAIR = hex('#120e0c');
const PATH = 0.15;
const SHIRTS = ['#e9e6dc', '#c8d6e6', '#2f5c94', '#b03a2e', '#e2b23c', '#2f7d56', '#8a3f7c', '#d77a9a', '#5c6770', '#e07b39'].map(hex);
const TROUSERS = ['#22262e', '#e6e2d6', '#34507a', '#5a4a38'].map(hex);
const RANGE = 95;

interface Walk {
  ax: number;
  az: number;
  fx: number;
  fz: number;
  /** usable stretch and its length */
  from: number;
  len: number;
  speed: number;
  phase: number;
  off: number;
}

export class People {
  private readonly body: Mesh;
  private readonly skin: Mesh;
  private readonly leg: Mesh;
  private readonly walks = new Map<number, Walk[]>();
  private readonly max: number;
  private readonly bodyM: Float32Array;
  private readonly legM: Float32Array;
  private readonly bodyC: Float32Array;
  private readonly legC: Float32Array;
  private listAt = 0;
  private nearWalks: Walk[] = [];
  private nearSpots: Spot[] = [];
  count = 0;

  constructor(
    scene: Scene,
    private readonly net: RoadNetwork,
    private readonly areas: AreaIndex | undefined,
    private readonly seed: string,
    max: number,
  ) {
    this.max = max;
    const mat = new PBRMaterial('people', scene);
    mat.roughness = 0.9;
    mat.metallic = 0;
    const make = (name: string, draw: (k: Kit) => void) => {
      const k = new Kit(new Geo());
      draw(k);
      const m = k.geo.toMesh(name, scene, mat)!;
      m.doNotSyncBoundingInfo = false;
      m.alwaysSelectAsActiveMesh = true;
      m.isVisible = false;
      return m;
    };
    const white: Rgb = [1, 1, 1];
    // Clothes take the individual's colours; skin and hair are a separate mesh so that they do not.
    this.body = make('people-body', (k) => {
      k.tube(0, HIP - 0.06, 0, 0.15, 0.3, white, 9, 0.16);
      k.tube(0, HIP + 0.24, 0, 0.16, 0.3, white, 9, 0.09);
      for (const s of [-1, 1]) k.tube(s * 0.2, HIP + 0.24, 0, 0.05, 0.26, white, 6, 0.06);
    });
    this.skin = make('people-skin', (k) => {
      k.tube(0, HIP + 0.52, 0, 0.055, 0.1, SKIN, 6);
      k.tube(0, HIP + 0.6, 0.01, 0.075, 0.08, SKIN, 8, 0.095);
      k.tube(0, HIP + 0.68, 0.01, 0.095, 0.08, SKIN, 8, 0.09);
      k.tube(0, HIP + 0.71, -0.012, 0.102, 0.05, HAIR, 8, 0.095);
      k.tube(0, HIP + 0.76, -0.012, 0.095, 0.05, HAIR, 8, 0.04);
      k.box(0, HIP + 0.62, -0.08, 0.16, 0.12, 0.05, HAIR, 'klr');
      for (const s of [-1, 1]) k.tube(s * 0.215, HIP - 0.06, 0.03, 0.033, 0.31, SKIN, 6, 0.042);
    });
    this.leg = make('people-leg', (k) => {
      k.tube(0, -HIP + 0.07, 0, 0.058, HIP - 0.07, white, 7, 0.085);
      k.box(0, -HIP, 0.05, 0.09, 0.07, 0.25, hex('#2a201a'), 'fklrt');
    });
    this.bodyM = new Float32Array(max * 16);
    this.legM = new Float32Array(max * 32);
    this.bodyC = new Float32Array(max * 4);
    this.legC = new Float32Array(max * 8);
    this.body.thinInstanceSetBuffer('matrix', this.bodyM, 16, false);
    this.skin.thinInstanceSetBuffer('matrix', this.bodyM, 16, false);
    this.body.thinInstanceSetBuffer('color', this.bodyC, 4, false);
    this.leg.thinInstanceSetBuffer('matrix', this.legM, 16, false);
    this.leg.thinInstanceSetBuffer('color', this.legC, 4, false);
  }

  get meshes() {
    return [this.body, this.skin, this.leg];
  }

  /** Is the point in front of the viewer (or right beside them, where it can still throw a shadow into view)? */
  look: { x: number; z: number } | null = null;

  /** Walkers of one road: only on stretches of footpath with no side road across them. */
  walksOn(id: number): Walk[] {
    const hit = this.walks.get(id);
    if (hit) return hit;
    const out: Walk[] = [];
    this.walks.set(id, out);
    const net = this.net;
    const e = net.edges[id]!;
    if (e.cls < 1 || e.cls > 4 || e.length < 40) return out;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const [fx, fz] = [(b.x - a.x) / e.length, (b.z - a.z) / e.length];
    const rng = createRng(this.seed, `walk:${id}`);
    const D = districtAt(this.areas, (a.x + b.x) / 2, (a.z + b.z) / 2);
    for (const side of e.oneway ? [1] : [1, -1]) {
      const off = side * (e.halfWidth + 1.7);
      const ok = (d: number) => {
        const n = nearestEdge(net, a.x + fx * d - fz * off, a.z + fz * d + fx * off, 40);
        return n.edge === id || n.clearance > 1.2;
      };
      let from = -1;
      const end = e.length - b.radius - 4;
      for (let d = a.radius + 4; d <= end + 8; d += 8) {
        const good = d <= end && ok(d);
        if (good && from < 0) from = d;
        if (good || from < 0) continue;
        const len = d - 8 - from;
        if (len > 16) {
          const n = Math.floor((len / 26) * D.people + rng.next());
          for (let i = 0; i < n; i++) out.push({ ax: a.x, az: a.z, fx, fz, from, len, speed: 0.95 + rng.next() * 0.55, phase: rng.next() * 2 * len, off: off + (rng.next() - 0.5) * 1.5 });
        }
        from = -1;
      }
    }
    return out;
  }

  update(x: number, z: number, carX: number, carZ: number, t: number, spots: () => Iterable<Spot[]>, limit = this.max) {
    const now = performance.now();
    if (now >= this.listAt) {
      this.listAt = now + 700;
      this.nearWalks = edgesNear(this.net, x, z, RANGE).flatMap((id) => this.walksOn(id));
      this.nearSpots = [];
      for (const list of spots()) for (const s of list) if (Math.abs(s.x - x) < RANGE && Math.abs(s.z - z) < RANGE) this.nearSpots.push(s);
      this.nearSpots.sort((p, q) => (p.x - x) ** 2 + (p.z - z) ** 2 - (q.x - x) ** 2 - (q.z - z) ** 2);
    }
    let n = 0;
    const put = (px: number, pz: number, yaw: number, swing: number, key: number, y: number) => {
      if (n >= limit || (this.look && (px - x) * this.look.x + (pz - z) * this.look.z < -4)) return;
      const [dx, dz] = [px - carX, pz - carZ];
      const d = Math.hypot(dx, dz) || 1;
      if (d < 3.2) (px += (dx / d) * (3.2 - d)), (pz += (dz / d) * (3.2 - d));
      const h = Math.imul(key ^ (key >>> 15), 0x9e3779b1) >>> 0;
      const size = 0.92 + (h % 17) / 100;
      const shirt = SHIRTS[h % SHIRTS.length]!;
      const saree = (h >>> 5) % 5 === 0;
      const lower = saree ? shirt : TROUSERS[(h >>> 9) % 4]!;
      upright(this.bodyM, n * 16, px, y - Math.abs(swing) * 0.03, pz, yaw, 0, size, size);
      this.bodyC.set(shirt, n * 4);
      this.bodyC[n * 4 + 3] = 1;
      for (let s = 0; s < 2; s++) {
        const side = s ? 1 : -1;
        const o = side * 0.085 * size;
        const at = n * 2 + s;
        upright(this.legM, at * 16, px + Math.cos(yaw) * o, y + HIP * size, pz - Math.sin(yaw) * o, yaw, side * swing * (saree ? 0.5 : 1), size * (saree ? 1.75 : 1), size);
        this.legC.set(lower, at * 4);
        this.legC[at * 4 + 3] = 1;
      }
      n++;
    };
    for (const s of this.nearSpots) {
      if (n >= limit * 0.6) break;
      const key = Math.round(s.x * 31 + s.z * 17);
      put(s.x, s.z, s.yaw + Math.sin(t * 0.35 + key) * 0.25, 0.04, key, s.y);
    }
    for (const w of this.nearWalks) {
      const q = (((w.phase + w.speed * t) % (2 * w.len)) + 2 * w.len) % (2 * w.len);
      const back = q > w.len;
      const d = w.from + (back ? 2 * w.len - q : q);
      const [px, pz] = [w.ax + w.fx * d - w.fz * w.off, w.az + w.fz * d + w.fx * w.off];
      if (Math.abs(px - x) > RANGE || Math.abs(pz - z) > RANGE) continue;
      put(px, pz, Math.atan2(w.fx, w.fz) + (back ? Math.PI : 0), Math.sin(t * w.speed * 4.4 + w.phase) * 0.42, Math.round(w.phase * 1000), PATH);
    }
    this.count = n;
    for (const [m, k] of [[this.body, n], [this.skin, n], [this.leg, n * 2]] as const) {
      m.isVisible = n > 0;
      m.thinInstanceCount = k;
      if (!n) continue;
      m.thinInstanceBufferUpdated('matrix');
      if (m !== this.skin) m.thinInstanceBufferUpdated('color');
    }
  }
}

/** Scale, then lean by `pitch`, then turn to `yaw`, then move: written straight into an instance buffer. */
function upright(out: Float32Array, o: number, x: number, y: number, z: number, yaw: number, pitch: number, wide: number, tall: number) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  out[o] = cy * wide;
  out[o + 1] = 0;
  out[o + 2] = -sy * wide;
  out[o + 3] = 0;
  out[o + 4] = sy * sp * tall;
  out[o + 5] = cp * tall;
  out[o + 6] = cy * sp * tall;
  out[o + 7] = 0;
  out[o + 8] = sy * cp * wide;
  out[o + 9] = -sp * wide;
  out[o + 10] = cy * cp * wide;
  out[o + 11] = 0;
  out[o + 12] = x;
  out[o + 13] = y;
  out[o + 14] = z;
  out[o + 15] = 1;
}
