/**
 * Chennai street life for one streamed cell: shopfronts, balconies, compound walls, bus shelters, power lines, tea
 * stalls, parked two-wheelers and the state of the road surface. Drawn on the server's own building plots (nothing here
 * is solid, and nothing solid is added or moved), in three merged meshes per cell plus the parked
 * two-wheelers (instanced).
 */
import type { Glow } from '../nightLight';
import { Color3, Matrix, PBRMaterial, Vector3, type Mesh, type Scene } from '@babylonjs/core';
import { createRng, nearestEdge, type AreaIndex, type Building, type RoadNetwork, sheltersOn } from '@redline/shared';
import { Geo } from '../geo';
import { weather } from '../weathering';
import { ADS, BOARD, SHOPS, TILE, streetAtlas, type Rect, type StreetAtlas } from './atlas';
import { cable, hex, Kit, type Rgb } from './kit';
import { districtAt, frontageOf, type District, type Frontage } from './plan';

const GROUND = -0.3;
const PATH = 0.15;
const APRON = 0.12;
const STOREY = 3.2;
const BLOCK = 200;

const STEEL = hex('#6d7478');
const DARK = hex('#23272a');
const CONCRETE = hex('#b5afa3');
const POLE = hex('#a7a196');
const WOOD = hex('#6b4a2b');
const RUBBER = hex('#17181a');
const BIKES = ['#8f1d1d', '#1c1f24', '#1f3f7a', '#8a8f94', '#d8d9d6', '#3d6b3a', '#b0641c'].map(hex);
const CLOTHES = ['#c8352f', '#e8e4d8', '#2f62a8', '#e0a92c', '#3b8a5a', '#8b3c86', '#d97aa0'].map(hex);
const SHUTTERS: Rect[] = [TILE.shutterGrey, TILE.shutterBlue, TILE.shutterRust];
const INTERIOR = { food: TILE.tiffin, general: TILE.grocery, cloth: TILE.cloth, phone: TILE.counter, medical: TILE.counter, work: TILE.grocery, coast: TILE.grocery, office: TILE.glassShop };

/** Somebody standing about: at a stall, a shop or a bus stop. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
interface Parked {
  x: number;
  z: number;
  yaw: number;
  col: Rgb;
  scooter: boolean;
}
export interface StreetCell {
  /** large parts, worth drawing further away: one mesh per 200 m block, with the middle of the block */
  fronts: { mesh: Mesh; x: number; z: number }[];
  /** small parts and road-surface marks, only near the camera */
  near: Mesh[];
  spots: Spot[];
  /** open shops, which light the pavement after dark */
  glows: Glow[];
}

export class StreetBuilder {
  private readonly atlas: StreetAtlas;
  private readonly solid: PBRMaterial;
  readonly decal: PBRMaterial;
  private readonly bikeTpl: Mesh[];

  constructor(
    private readonly scene: Scene,
    private readonly net: RoadNetwork,
    private readonly areas: AreaIndex | undefined,
    private readonly seed: string,
    /** low preset: smaller pictures, and only the road marks that read at speed */
    private readonly plain: boolean,
  ) {
    this.atlas = streetAtlas(scene, plain ? 1024 : 2048);
    this.solid = new PBRMaterial('street', scene);
    this.solid.albedoTexture = this.atlas.day;
    this.solid.emissiveTexture = this.atlas.night;
    this.solid.emissiveColor = Color3.Black();
    this.solid.roughness = 0.78;
    this.solid.metallic = 0;
    this.solid.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    if (!plain) weather(this.solid, { macro: 0.22, grime: 0.25 });
    this.decal = new PBRMaterial('street-decal', scene);
    this.decal.albedoTexture = this.atlas.day;
    this.decal.useAlphaFromAlbedoTexture = true;
    this.decal.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    this.decal.roughness = 0.95;
    this.decal.metallic = 0;
    this.decal.zOffset = -1;
    this.decal.disableDepthWrite = true;
    this.bikeTpl = [this.bikeTemplate(true), this.bikeTemplate(false)];
  }

  /** 0 = day, 1 = dark: shops, boards and hoardings light up. */
  lighting(d: number) {
    const k = d * d * 1.25;
    this.solid.emissiveColor.set(k, k * 0.95, k * 0.86);
  }

  wallColour(b: Building): Rgb {
    const walls = districtAt(this.areas, b.x, b.z).walls;
    return hex(walls[Math.floor(b.tone * 9973) % walls.length]!);
  }

  build(key: string, buildings: readonly Building[], edges: readonly number[], paving: Geo): StreetCell {
    const blocks = new Map<string, Kit>();
    const block = (x: number, z: number) => {
      const k = `${Math.floor(x / BLOCK)},${Math.floor(z / BLOCK)}`;
      return blocks.get(k) ?? blocks.set(k, new Kit(new Geo())).get(k)!;
    };
    const small = new Kit(new Geo());
    const decal = new Kit(new Geo());
    const spots: Spot[] = [];
    const parked: Parked[] = [];
    const glows: Glow[] = [];
    for (const b of buildings) {
      if (b.tone < 0) continue; // landmarks bring their own details
      const front = block(b.x, b.z);
      this.roof(front, b);
      const f = frontageOf(this.net, b);
      if (f) this.frontage(front, small, paving, b, f, spots, parked, glows);
    }
    for (const id of edges) {
      const [a, b] = [this.net.nodes[this.net.edges[id]!.a]!, this.net.nodes[this.net.edges[id]!.b]!];
      this.roadside(block((a.x + b.x) / 2, (a.z + b.z) / 2), small, decal, id, spots);
    }
    const near: Mesh[] = [];
    // 'edge-' meshes stay out of the shadow map
    for (const m of [small.geo.toMesh(`street-small-${key}`, this.scene, this.solid), decal.geo.toMesh(`edge-decal-${key}`, this.scene, this.decal)]) {
      if (!m) continue;
      m.receiveShadows = true;
      near.push(m);
    }
    this.bikeTpl.forEach((tpl, i) => {
      const list = parked.filter((q) => q.scooter === !i);
      if (!list.length) return;
      const m = tpl.clone(`street-bikes-${i}-${key}`, null, true, false)!;
      m.makeGeometryUnique();
      m.unfreezeWorldMatrix();
      m.setEnabled(true);
      m.doNotSyncBoundingInfo = false;
      m.thinInstanceSetBuffer('matrix', new Float32Array(list.flatMap((q) => [...Matrix.RotationY(q.yaw).setTranslation(new Vector3(q.x, APRON, q.z)).m])), 16, true);
      m.thinInstanceSetBuffer('color', new Float32Array(list.flatMap((q) => [...q.col, 1])), 4, true);
      m.thinInstanceRefreshBoundingInfo(false);
      m.receiveShadows = true;
      near.push(m);
    });
    const fronts: StreetCell['fronts'] = [];
    for (const [k, kit] of blocks) {
      const mesh = kit.geo.toMesh(`street-block-${k}`, this.scene, this.solid);
      if (!mesh) continue;
      mesh.receiveShadows = true;
      const [bx, bz] = k.split(',').map((q) => (Number(q) + 0.5) * BLOCK) as [number, number];
      fronts.push({ mesh, x: bx, z: bz });
    }
    return { fronts, near, spots, glows };
  }

  /* ---------------- buildings ---------------- */

  private roof(k: Kit, b: Building) {
    const rng = createRng(this.seed, `roof:${Math.round(b.x)}:${Math.round(b.z)}`);
    const low = b.h < 14;
    const col = low ? this.wallColour(b) : CONCRETE;
    k.at(b.x, b.z, b.rot ?? 0, b.h);
    const [w, d] = [b.w, b.d];
    const p = low ? 0.85 : 1.1;
    k.box(0, 0, d / 2 - 0.08, w, p, 0.16, col, 'ft');
    k.box(0, 0, -d / 2 + 0.08, w, p, 0.16, col, 'kt');
    k.box(w / 2 - 0.08, 0, 0, 0.16, p, d, col, 'rt');
    k.box(-w / 2 + 0.08, 0, 0, 0.16, p, d, col, 'lt');
    if (rng.next() < 0.75) k.box((rng.next() - 0.5) * (w - 5), 0, (rng.next() - 0.5) * (d - 5), 3, 2.4, 3.2, col);
    if (!low) for (let i = 0; i < 2; i++) k.box((rng.next() - 0.5) * (w - 6), 0, (rng.next() - 0.5) * (d - 6), 2.4, 1.5, 1.7, STEEL);
  }

  private frontage(k: Kit, s: Kit, paving: Geo, b: Building, f: Frontage, spots: Spot[], parked: Parked[], glows: Glow[]) {
    const D = districtAt(this.areas, f.x, f.z);
    const rng = createRng(this.seed, `front:${Math.round(b.x)}:${Math.round(b.z)}`);
    const W = f.width;
    const wall = this.wallColour(b);
    for (const kit of [k, s]) kit.at(f.x, f.z, f.yaw);
    const [ax, az] = k.world(0, f.apron / 2);
    const cls = this.net.edges[f.edge]!.cls;
    const paved = () => paving.box(ax, az, W + 1.5, f.apron, GROUND, APRON, f.yaw, 2.4, 2.4, 2.4);
    const spot = (lx: number, lz: number, turn: number) => {
      const [x, z] = k.world(lx, lz);
      spots.push({ x, y: APRON, z, yaw: f.yaw + turn });
    };

    if (b.h < 14) {
      const floors = Math.max(1, Math.floor(b.h / STOREY));
      const old = rng.next() < D.old;
      const shop = rng.next() < D.shops && cls <= 5;
      // Projecting floor bands give the flat walls their relief and shade.
      for (let i = 1; i <= floors; i++) if (i * STOREY < b.h - 0.4) k.box(0, i * STOREY - 0.12, 0.16, W, 0.14, 0.34, CONCRETE, 'ftb');
      k.box(W / 2 - 0.35, GROUND, 0.06, 0.09, b.h - GROUND, 0.1, DARK, 'flr'); // rainwater pipe
      paved();
      if (shop)
        for (let i = 0; i < W / 5; i++) {
          const [x, z] = k.world(-W / 2 + 2.5 + i * 5, 2.2);
          glows.push({ x, z, lamp: false, color: i % 3 ? [1, 0.86, 0.62] : [0.8, 0.92, 1] });
        }
      if (shop) this.shops(k, s, W, wall, old, D, rng, spot);
      else this.house(k, W, wall, rng);
      this.upperFloors(k, s, W, floors, wall, old, rng);
      if (cls <= 3 && rng.next() < D.hoardings) this.roofHoarding(k, b.h, W, rng);
      if (shop && rng.next() < D.bikes) this.bikes(k, f.yaw, parked, W, f.apron, rng);
      return;
    }
    // Larger blocks: a compound wall with a gate, an entrance canopy, and balconies on the flats.
    paved();
    const flats = b.h < 28 && (b.tone * 997) % 1 >= 0.6;
    this.compoundWall(k, W, 1.5, flats ? wall : hex('#d9d2c4'), rng);
    k.box(0, 2.9, 1.1, 6.4, 0.3, 2.2, flats ? wall : CONCRETE, 'flrtb');
    for (const x of [-2.9, 2.9]) k.box(x, GROUND, 1.9, 0.3, 3.2, 0.3, CONCRETE, 'fklr');
    k.panel(0, GROUND, 0.06, 5, 3.2, TILE.lobby);
    if (flats) this.upperFloors(k, s, W, Math.min(8, Math.floor(b.h / STOREY)), wall, false, rng);
    else if (D.id === 'it' || rng.next() < 0.4) k.box(0, 3.3, 2.1, 5.6, 1.3, 0.14, DARK, 'fklrt', TILE.campus);
    if (cls <= 3 && rng.next() < D.hoardings * 0.6) this.roofHoarding(k, b.h, W, rng);
  }

  private shops(k: Kit, s: Kit, W: number, wall: Rgb, old: boolean, D: District, rng: ReturnType<typeof createRng>, spot: (x: number, z: number, turn: number) => void) {
    const n = Math.max(2, Math.round(W / 4.1));
    const bw = W / n;
    const pick = (i: number) => {
      const kind = rng.next() < 0.3 ? SHOPS[Math.floor(rng.next() * SHOPS.length)]![4] : D.trades[Math.floor(rng.next() * D.trades.length)]!;
      const list = SHOPS.map((q, j) => (q[4] === kind ? j : -1)).filter((j) => j >= 0);
      return list[(Math.floor(rng.next() * list.length) + i) % list.length]!;
    };
    k.box(0, GROUND, 0.12, W, 3.35, 0.24, wall, 'flr');
    k.box(0, APRON, 0.75, W, 0.16, 1.1, CONCRETE, 'flrt'); // raised plinth
    let last = -1;
    for (let i = 0; i < n; i++) {
      const x = -W / 2 + bw * (i + 0.5);
      let j = pick(i);
      if (j === last) j = (j + 1) % SHOPS.length;
      last = j;
      const kind = SHOPS[j]![4];
      const open = rng.next() < D.open;
      k.panel(x, APRON + 0.16, 0.26, bw - 0.5, 2.1, open ? INTERIOR[kind] : SHUTTERS[Math.floor(rng.next() * 3)]!);
      const boardH = 0.66 + rng.next() * 0.1;
      if (open || rng.next() < 0.8) k.box(x, 2.3 + rng.next() * 0.03, 0.42 + rng.next() * 0.12, bw - 0.14 - rng.next() * 0.3, boardH, 0.16, STEEL, 'flrtb', BOARD[j]);
      if (!open) continue;
      const r = rng.next();
      if (r < 0.5) {
        const tile = old ? TILE.sheet : r < 0.18 ? TILE.awningRed : r < 0.34 ? TILE.awningBlue : TILE.tarp;
        const out = 1.5 + rng.next() * 0.9;
        const [y0, y1] = [1.98 + rng.next() * 0.1, 2.32];
        k.quad([x + bw / 2 - 0.1, y0, out], [x - bw / 2 + 0.1, y0, out], [x - bw / 2 + 0.1, y1, 0.5], [x + bw / 2 - 0.1, y1, 0.5], tile, undefined, true);
        if (tile !== TILE.sheet) k.panel(x, y0 - 0.22, out, bw - 0.2, 0.22, tile, undefined, true);
        else for (const e of [-1, 1]) k.box(x + e * (bw / 2 - 0.2), APRON, out - 0.06, 0.06, y0 - APRON, 0.06, STEEL, 'fklr');
      }
      // goods and furniture put out in front
      if (kind === 'general' || kind === 'coast') for (let c = 0; c < 3; c++) this.crate(s, x - bw / 2 + 0.7 + c * 0.75, 1.65, rng);
      else if (kind === 'food') {
        for (const e of [-1, 1]) s.box(x + e * 0.95, APRON, 1.8, 0.36, 0.44, 0.36, hex(e > 0 ? '#b3261e' : '#1f5fa8'));
        s.box(x + bw / 2 - 0.5, APRON, 1.6, 0.6, 1, 0.06, WOOD, 'fkt', TILE.menu);
      } else if (kind === 'cloth') for (let c = 0; c < 4; c++) s.panel(x - bw / 2 + 0.6 + c * 0.7, 1.05, 0.62, 0.5, 1.45, TILE.plain, CLOTHES[Math.floor(rng.next() * CLOTHES.length)]!, true);
      if (rng.next() < 0.6 * D.people) spot(x + (rng.next() - 0.5) * 1.6, 1.8 + rng.next() * 1.4, Math.PI + (rng.next() - 0.5));
      if (rng.next() < 0.35 * D.people) spot(x + (rng.next() - 0.5) * 1.6, 2.6 + rng.next(), (rng.next() - 0.5) * 2);
    }
  }

  private house(k: Kit, W: number, wall: Rgb, rng: ReturnType<typeof createRng>) {
    k.panel((rng.next() - 0.5) * (W - 5), GROUND, 0.05, 2.6, 2.75, TILE.frontDoor, wall);
    this.compoundWall(k, W, 1.6, rng.next() < 0.5 ? wall : hex('#e9e2d2'), rng);
  }

  private compoundWall(k: Kit, W: number, lz: number, col: Rgb, rng: ReturnType<typeof createRng>) {
    const h = 1.35 + rng.next() * 0.4;
    const gate = 3.4;
    const gx = (rng.next() - 0.5) * (W - gate - 2) * 0.6;
    for (const [a, b] of [[-W / 2, gx - gate / 2], [gx + gate / 2, W / 2]] as const) {
      const n = Math.max(1, Math.round((b - a) / 3.4));
      const w = (b - a) / n;
      for (let i = 0; i < n; i++) {
        const x = a + w * (i + 0.5);
        k.panel(x, APRON, lz, w, h, rng.next() < 0.14 ? TILE.posters : TILE.wall, col);
        k.panel(x, APRON, lz, w, h, TILE.wall, col, true);
        k.box(a + w * i, APRON, lz, 0.3, h + 0.22, 0.3, col);
      }
      k.box((a + b) / 2, APRON + h, lz, b - a, 0.09, 0.26, CONCRETE);
      k.box(b, APRON, lz, 0.3, h + 0.22, 0.3, col);
    }
    k.panel(gx, APRON, lz, gate, h + 0.15, TILE.gate, undefined, true);
  }

  private upperFloors(k: Kit, s: Kit, W: number, floors: number, wall: Rgb, old: boolean, rng: ReturnType<typeof createRng>) {
    const n = Math.max(2, Math.round(W / 4.4));
    const bw = W / n;
    const balcony = Array.from({ length: n }, () => rng.next() < 0.45);
    const grille = rng.next() < 0.4;
    for (let f = 1; f < floors; f++)
      for (let i = 0; i < n; i++) {
        const x = -W / 2 + bw * (i + 0.5);
        const y = f * STOREY;
        if (balcony[i]) {
          k.panel(x, y, 0.05, bw - 0.5, 2.75, TILE.balconyDoor, wall);
          k.box(x, y - 0.05, 0.62, bw - 0.4, 0.14, 1.24, CONCRETE, 'flrb');
          k.panel(x, y + 0.08, 1.2, bw - 0.4, 0.95, grille ? TILE.grille : TILE.railing, undefined, true);
          for (const e of [-1, 1]) k.box(x + e * (bw / 2 - 0.22), y + 0.08, 0.62, 0.05, 0.95, 1.2, wall, 'lrt');
          if (rng.next() < 0.4) for (let c = 0; c < 3; c++) s.panel(x - 0.8 + c * 0.75, y + 0.55, 1.25, 0.6, 0.75 + rng.next() * 0.3, TILE.plain, CLOTHES[Math.floor(rng.next() * CLOTHES.length)]!, true);
        } else if (old && rng.next() < 0.6) {
          k.panel(x, y + 0.5, 0.05, 1.9, 1.9, TILE.oldWindow, wall);
          k.box(x, y + 2.4, 0.3, 2.2, 0.08, 0.6, CONCRETE, 'flrtb');
        } else if (rng.next() < 0.4) {
          s.box(x + bw / 2 - 0.75, y + 0.35, 0.26, 0.86, 0.6, 0.34, hex('#d5d5cc'), 'flrtb', TILE.fan);
        }
      }
  }

  private roofHoarding(k: Kit, h: number, W: number, rng: ReturnType<typeof createRng>) {
    const w = Math.min(W - 1, 9);
    const ad = ADS[Math.floor(rng.next() * ADS.length)]!;
    for (const x of [-w / 2 + 0.6, 0, w / 2 - 0.6]) k.box(x, h, -0.9, 0.14, 1.9, 0.14, STEEL, 'fklr');
    k.box(0, h + 1.5, -0.8, w, w / 2, 0.18, STEEL, 'fklrtb', ad);
  }

  /* ---------------- things on the ground ---------------- */

  private crate(s: Kit, x: number, z: number, rng: ReturnType<typeof createRng>) {
    s.box(x, APRON, z, 0.62, 0.5, 0.5, WOOD, 'fklr');
    s.quad([x - 0.31, APRON + 0.5, z + 0.25], [x + 0.31, APRON + 0.5, z + 0.25], [x + 0.31, APRON + 0.6 + rng.next() * 0.06, z - 0.25], [x - 0.31, APRON + 0.6, z - 0.25], TILE.fruit);
  }

  /** A row of parked two-wheelers, noses to the wall. */
  private bikes(k: Kit, yaw: number, out: Parked[], W: number, apron: number, rng: ReturnType<typeof createRng>) {
    const n = 2 + Math.floor(rng.next() * Math.min(7, W / 1.4 - 2));
    const x0 = -W / 2 + 0.8 + rng.next() * Math.max(0, W - n * 0.85 - 1.5);
    for (let i = 0; i < n; i++) if (rng.next() < 0.85) {
        const [x, z] = k.world(x0 + i * 0.85 + rng.next() * 0.12, apron - 1.5 + rng.next() * 0.25);
        out.push({ x, z, yaw: yaw + (rng.next() - 0.5) * 0.12, col: BIKES[Math.floor(rng.next() * BIKES.length)]!, scooter: rng.next() < 0.5 });
      }
  }

  /** White parts take the colour of the individual machine. */
  private bikeTemplate(scooter: boolean): Mesh {
    const s = new Kit(new Geo());
    const own: Rgb = [1, 1, 1];
    const r = scooter ? 0.22 : 0.3;
    for (const e of [0.62, -0.62]) s.wheel(0, 0, e, r, 0.09, RUBBER, STEEL);
    if (scooter) {
      s.box(0, 0.3, 0.38, 0.3, 0.42, 0.62, own);
      s.box(0, 0.22, -0.1, 0.26, 0.08, 0.5, DARK);
      s.box(0, 0.25, -0.42, 0.36, 0.7, 0.1, own);
      s.box(0, 0.44, -0.62, 0.14, 0.05, 0.42, own);
    } else {
      s.box(0, 0.28, 0, 0.24, 0.36, 0.44, STEEL);
      s.box(0, 0.64, -0.18, 0.28, 0.2, 0.46, own);
      s.box(0, 0.62, 0.55, 0.18, 0.05, 0.5, own);
      s.box(0, 0.3, -0.6, 0.07, 0.62, 0.07, STEEL);
    }
    s.box(0, 0.72, 0.34, 0.26, 0.09, 0.66, RUBBER);
    s.box(0, 0.98, -0.46, 0.62, 0.05, 0.05, RUBBER);
    s.box(0, 0.84, -0.55, 0.16, 0.16, 0.1, hex('#d8d8d0'));
    const m = s.geo.toMesh('street-bike-tpl', this.scene, this.solid)!;
    m.setEnabled(false);
    return m;
  }

  private stall(k: Kit, s: Kit, x: number, z: number, yaw: number, rng: ReturnType<typeof createRng>, spots: Spot[]) {
    k.at(x, z, yaw);
    s.at(x, z, yaw);
    const tarp = [TILE.tarp, TILE.awningRed, TILE.sheet, TILE.awningBlue][Math.floor(rng.next() * 4)]!;
    const y = APRON;
    k.box(0, GROUND, 0.4, 4, APRON - GROUND, 3.8, CONCRETE);
    for (const [px, pz] of [[-1.25, 0.8], [1.25, 0.8], [-1.25, -0.8], [1.25, -0.8]] as const) k.box(px, y, pz, 0.06, 2.45, 0.06, STEEL, 'fklr');
    k.quad([1.6, y + 2.25, 1.3], [-1.6, y + 2.25, 1.3], [-1.6, y + 2.6, -1], [1.6, y + 2.6, -1], tarp, undefined, true);
    const j = [0, 14, 19, 23][Math.floor(rng.next() * 4)]!;
    k.box(0, y + 1.95, 1.02, 2.3, 0.55, 0.05, STEEL, 'fk', BOARD[j]);
    s.box(0, y, 0.25, 2.2, 0.92, 0.75, hex(rng.next() < 0.5 ? '#2f6f8f' : '#a8662c'));
    s.box(-0.65, y + 0.92, 0.25, 0.4, 0.42, 0.4, hex('#c9cdce'));
    s.tube(0.1, y + 0.92, 0.25, 0.17, 0.34, hex('#b8864a'), 8);
    for (let i = 0; i < 4; i++) s.tube(0.5 + i * 0.13, y + 0.92, 0.45, 0.05, 0.16, hex(['#d98b1f', '#efe6c8', '#7b3a1c', '#c9b26a'][i]!), 6);
    s.box(1.0, y, 1.3, 0.5, 0.7, 0.05, WOOD, 'fkt', TILE.menu);
    s.box(-0.3, y + 0.38, 1.85, 1.5, 0.06, 0.3, WOOD, 'fklrtb');
    for (const e of [-0.95, 0.35]) s.box(e, y, 1.85, 0.06, 0.38, 0.26, WOOD, 'fklr');
    const put = (lx: number, lz: number, turn: number) => {
      const [wx, wz] = k.world(lx, lz);
      spots.push({ x: wx, y: APRON, z: wz, yaw: yaw + turn });
    };
    put(-0.2, -0.55, 0);
    put(-0.7, 1.4, Math.PI);
    if (rng.next() < 0.8) put(0.4, 1.45, Math.PI + 0.5);
    if (rng.next() < 0.5) put(1.9, 0.9, -1.4);
  }

  private shelter(k: Kit, s: Kit, x: number, z: number, yaw: number, D: District, rng: ReturnType<typeof createRng>, spots: Spot[]) {
    k.at(x, z, yaw);
    s.at(x, z, yaw);
    const y = PATH;
    for (const px of [-3, 0, 3]) k.box(px, y, -0.62, 0.1, 2.6, 0.1, STEEL, 'fklr');
    k.box(0, y + 2.55, 0, 7, 0.12, 1.9, hex('#c9ced1'), 'fklrtb');
    k.box(0, y + 2.68, 0.88, 5, 0.75, 0.1, STEEL, 'fklrtb', TILE.stop);
    k.panel(-1.5, y + 0.6, -0.6, 2.9, 1.6, ADS[Math.floor(rng.next() * ADS.length)]!, undefined, true);
    k.box(3.25, y, 0.2, 1.1, 2.2, 0.16, STEEL, 'fklrt', TILE.stopAd);
    s.box(-0.6, y + 0.42, -0.32, 4.4, 0.06, 0.36, STEEL, 'fklrtb');
    for (const px of [-2.4, -0.6, 1.2]) s.box(px, y, -0.32, 0.07, 0.42, 0.3, STEEL, 'fklr');
    const n = Math.round((2 + rng.next() * 4) * D.people);
    for (let i = 0; i < n; i++) {
      const [wx, wz] = k.world(-2.8 + (i + rng.next() * 0.4) * (5.4 / Math.max(1, n)), 0.15 + rng.next() * 0.75);
      spots.push({ x: wx, y: PATH, z: wz, yaw: yaw + (rng.next() - 0.5) * 1.8 });
    }
  }

  /* ---------------- along the road ---------------- */

  private roadside(k: Kit, s: Kit, decal: Kit, id: number, spots: Spot[]) {
    const net = this.net;
    const e = net.edges[id]!;
    const a = net.nodes[e.a]!;
    const b = net.nodes[e.b]!;
    const L = e.length;
    if (L < 24) return;
    const D = districtAt(this.areas, (a.x + b.x) / 2, (a.z + b.z) / 2);
    const rng = createRng(this.seed, `street:${id}`);
    const [fx, fz] = [(b.x - a.x) / L, (b.z - a.z) / L];
    const along = Math.atan2(fx, fz);
    /** s metres from node a, `off` to the left of a→b */
    const at = (d: number, off: number): [number, number] => [a.x + fx * d - fz * off, a.z + fz * d + fx * off];
    const [m0, m1] = [Math.min(L * 0.4, a.radius + 6), L - Math.min(L * 0.4, b.radius + 6)];
    const hw = e.halfWidth;
    const clear = (x: number, z: number, m: number) => {
      const n = nearestEdge(net, x, z, 40);
      return n.edge === id || n.clearance > m;
    };
    /** yaw that faces the carriageway from the left (+1) or right (−1) verge */
    const facing = (side: number) => along + (side * Math.PI) / 2;

    for (const q of sheltersOn(net, id)) this.shelter(k, s, q.x, q.z, q.yaw, D, rng, spots);

    // Overhead lines on concrete poles, one side of the road.
    if (D.poles && e.cls >= 2 && L > 45) {
      const side = e.oneway || rng.next() < 0.5 ? 1 : -1;
      const n = Math.max(1, Math.round((m1 - m0) / 34));
      let prev: [number, number] | null = null;
      for (let i = 0; i <= n; i++) {
        const [x, z] = at(m0 + ((m1 - m0) * i) / n, side * (hw + 3.7));
        if (!clear(x, z, 1.5)) {
          prev = null;
          continue;
        }
        k.at(x, z, along);
        k.box(0, GROUND, 0, 0.24, 8.2, 0.2, POLE, 'fklr');
        k.box(0, 7.35, 0, 1.5, 0.1, 0.1, STEEL, 'fklrtb');
        for (const o of [-0.68, 0, 0.68]) k.box(o, 7.45, 0, 0.07, 0.16, 0.07, hex('#e3ded2'), 'fklr');
        if (rng.next() < 0.16) {
          k.box(0, 4.6, 0.5, 0.95, 1.1, 0.7, STEEL, 'fklrtb');
          k.box(0, 0.6, 0.28, 0.6, 0.9, 0.3, hex('#9aa0a0'), 'fklrt');
        } else if (rng.next() < 0.5) k.box(0, 1.1, 0.12, 0.34, 0.5, 0.03, STEEL, 'fk', TILE.posters);
        if (prev) {
          const [cx, sx] = [Math.cos(along), Math.sin(along)];
          for (const o of [-0.68, 0, 0.68]) cable(k.geo, [prev[0] + o * cx, 7.6, prev[1] - o * sx], [x + o * cx, 7.6, z - o * sx], 0.45 + rng.next() * 0.2, 0.028, RUBBER);
          // telephone and cable-TV lines, slung lower and looser
          cable(k.geo, [prev[0], 6.2, prev[1]], [x, 6.05, z], 0.8 + rng.next() * 0.5, 0.05, RUBBER);
        }
        prev = [x, z];
      }
    }

    // Tea stalls and hoardings stand on the verge, where no building is.
    if (e.cls >= 1 && e.cls <= 5)
      for (let d = m0 + rng.next() * 60; d < m1; d += 55 + rng.next() * 60) {
        const side = e.oneway ? 1 : rng.next() < 0.5 ? 1 : -1;
        const r = rng.next();
        const [x, z] = at(d, side * (hw + 5));
        if (!clear(x, z, 4)) continue;
        if (r < D.stalls * 0.6) this.stall(k, s, x, z, facing(side), rng, spots);
        else if (r > 0.9 && e.cls <= 3) {
          k.at(x, z, along + (side > 0 ? Math.PI - 0.35 : 0.35));
          for (const o of [-1.7, 1.7]) k.box(o, GROUND, 0, 0.16, 3.4, 0.16, STEEL, 'fklr');
          k.box(0, 2.9, 0, 5, 2.5, 0.16, STEEL, 'fklrtb', ADS[Math.floor(rng.next() * ADS.length)]!);
        }
      }

    // ---- road surface ----
    const lw = Math.min(net.laneWidth, hw);
    const mark = (d: number, off: number, w: number, len: number, r: Rect, turn = 0, y = 0.008) => {
      const [x, z] = at(d, off);
      if (!clear(x, z, w)) return;
      decal.at(x, z, along + turn);
      decal.floor(0, y, 0, w, len, r);
    };
    const flip = () => (rng.next() < 0.5 ? 0 : Math.PI);
    for (let d = m0 + rng.next() * 50; d < m1; d += 45 + rng.next() * 60) mark(d, (Math.floor(rng.next() * 2) + 0.5) * lw * (rng.next() < 0.5 ? 1 : -1), 0.8, 0.8, TILE.manhole);
    if (e.cls <= 4 && e.cls > 0) for (let d = m0 + rng.next() * 20; d < m1; d += 24) for (const side of e.oneway ? [1] : [1, -1]) mark(d, side * (hw - 0.27), 0.5, 0.75, TILE.grate);
    const step = 26 / (0.35 + D.wear);
    for (let d = m0 + rng.next() * step; d < m1; d += step * (0.5 + rng.next())) {
      const off = (rng.next() * 2 - 1) * (hw - 1.4);
      const r = rng.next();
      if (this.plain && r >= 0.42 && r < 0.78) continue;
      if (r < 0.42) mark(d, off, 1.2 + rng.next() * 2, 1.6 + rng.next() * 5, TILE.patch, flip());
      else if (r < 0.78) mark(d, off, 3, 3 + rng.next() * 3, TILE.crack, flip());
      else if (r < 0.78 + 0.1 * D.wear) mark(d, Math.sign(off || 1) * (hw - 0.7), 0.7 + rng.next() * 0.6, 0.8 + rng.next() * 1.1, TILE.pothole, flip());
      else mark(d, off, 2, 4, TILE.stain, flip());
    }
    // Oil where vehicles wait at the stop lines.
    if (!this.plain) for (const d of [m0 + 5, m1 - 5]) for (let l = 0; l < 2; l++) mark(d + rng.next() * 3, (l + 0.5) * lw * (d < L / 2 ? -1 : 1) * (e.oneway ? 0.5 : 1), 1.7, 6, TILE.stain);
  }

  /** Speed breaker (IRC:99 round top: 3.7 m long, 0.10 m high) or a broken patch; positions come from the shared surface model. */
  hazard(name: string, kind: 'hump' | 'patch', x: number, z: number, yaw: number, width: number, depth: number): Mesh {
    const k = new Kit(new Geo()).at(x, z, yaw);
    if (kind === 'patch') {
      k.floor(0, 0.009, 0, width * 1.5, depth * 1.4, TILE.pothole);
      k.floor(width * 0.55, 0.009, depth * 0.7, width, depth * 0.9, TILE.crack);
    } else {
      const n = 8;
      const cols = Math.max(1, Math.round(width / 3.7));
      const w = width / cols;
      const y = (t: number) => 0.012 + 0.1 * (1 - (2 * t - 1) ** 2);
      const [u0, v0, u1, v1] = TILE.breaker;
      for (let c = 0; c < cols; c++)
        for (let i = 0; i < n; i++) {
          const [t0, t1] = [i / n, (i + 1) / n];
          const [x0, x1] = [-width / 2 + c * w, -width / 2 + (c + 1) * w];
          const [z0, z1] = [(t0 - 0.5) * depth, (t1 - 0.5) * depth];
          k.quad([x1, y(t0), z0], [x0, y(t0), z0], [x0, y(t1), z1], [x1, y(t1), z1], [u0, v0 + (v1 - v0) * t0, u1, v0 + (v1 - v0) * t1]);
        }
    }
    const m = k.geo.toMesh(name, this.scene, kind === 'patch' ? this.decal : this.solid)!;
    m.receiveShadows = true;
    return m;
  }
}
