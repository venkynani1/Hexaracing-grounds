/**
 * Static world, built per 400 m streaming cell from the OSM road graph (same graph the server simulates).
 * Visual only: roads are drawn exactly where the simulation's carriageways are; buildings are exactly the
 * server's collision boxes (procedural, shared), only dressed with textured facades.
 */
import {
  Color3,
  DynamicTexture,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  StandardMaterial,
  Texture,
  Vector3,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import {
  BUILDING_CELL,
  createRng,
  CROSSING,
  deHeading,
  deStop,
  lanePoint,
  RAILING,
  type Building,
  type Post,
  type ProceduralBuildings,
  type Roadside,
  type RoadNetwork,
  type SignalColor,
} from '@redline/shared';
import { Geo } from './geo';
import type { WorldMaterials } from './materials';
import { weather } from './weathering';
import type { StreetBuilder, StreetCell } from './street/build';

export const CELL = 400;
export const Y = { ground: -0.3, road: 0, mark: 0.012, kerb: 0.17, path: 0.15, median: 0.32 };

/** Height of a narrow concrete divider. */
const BARRIER = 0.82;
/** Pedestrian railing behind the footpath: bottom, top, and the length of one bay, metres. */
const RAIL = { y0: Y.path, y1: Y.path + 1.05, bay: 2.4 };

export interface SignalCell {
  heads: { node: number; heading: number; x: number; z: number }[];
  lamps: Record<SignalColor, { on: Mesh; off: Mesh }>;
  state: string;
}
export interface CellContent {
  meshes: Mesh[];
  /** detail meshes only shown in the cells nearest the camera (lamps, palms, signs, tanks) */
  detail: Mesh[];
  /** shopfronts, shelters, walls and power lines: worth drawing further than `detail` */
  street: StreetCell;
  signals: SignalCell | null;
}

export interface PropTemplates {
  /** licensed concrete barrier (closures) — optional */
  barrier: Mesh | null;
}

export class WorldBuilder {
  private readonly cellEdges = new Map<string, number[]>();
  private readonly cellNodes = new Map<string, number[]>();
  private readonly stripeMat: PBRMaterial;
  private readonly signMat: StandardMaterial;
  private readonly railMat: StandardMaterial;
  /** The synthetic test grid has no railing, so none is drawn there. */
  private readonly railed: boolean;
  private readonly lampOn: Record<SignalColor, StandardMaterial>;
  private readonly lampOff: Record<SignalColor, StandardMaterial>;
  private readonly palmTpl: Mesh[];
  private readonly signTpl: Mesh[];
  private readonly tankTpl: Mesh;
  private readonly headTpl: Mesh;
  private readonly poleTpl: Mesh;
  private readonly lampTpl: Mesh[];
  private readonly twinLampTpl: Mesh[];
  private readonly gritMat: PBRMaterial;
  private readonly contactMat: StandardMaterial;
  private pools!: StandardMaterial;
  private bulb!: StandardMaterial;
  lighting(d:number){
    this.bulb.emissiveColor.set(.68+d*2,.74+d*1.7,.76+d*1.1);
    this.pools.alpha=.34*d*d;
    this.street.lighting(d);
  }

  constructor(
    private readonly scene: Scene,
    private readonly net: RoadNetwork,
    private readonly roadside: Roadside,
    private readonly mats: WorldMaterials,
    private readonly procedural: ProceduralBuildings | null,
    private readonly fixedBuildings: Building[],
    private readonly seed: string,
    private readonly props: PropTemplates,
    readonly street: StreetBuilder,
  ) {
    const cellOf = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    for (const e of net.edges) {
      const a = net.nodes[e.a]!;
      const b = net.nodes[e.b]!;
      const k = cellOf((a.x + b.x) / 2, (a.z + b.z) / 2);
      (this.cellEdges.get(k) ?? this.cellEdges.set(k, []).get(k)!).push(e.id);
    }
    for (const n of net.nodes) {
      const k = cellOf(n.x, n.z);
      (this.cellNodes.get(k) ?? this.cellNodes.set(k, []).get(k)!).push(n.id);
    }
    // Kerb blocks painted alternately black and white, as in the OMR reference photos: 0.6 m precast blocks with open
    // joints and hand-painted, uneven coats. Eight different blocks per 4.8 m; the weathering breaks up the repeat.
    const st = new DynamicTexture('kerb-stripe', { width: 1024, height: 64 }, scene, true);
    const c = st.getContext() as unknown as CanvasRenderingContext2D;
    const kr = createRng('kerb', 'paint');
    for (let i = 0; i < 8; i++) {
      const v = i % 2 ? 24 + kr.next() * 22 : 176 + kr.next() * 34;
      c.fillStyle = `rgb(${v},${v * 0.985},${v * 0.94})`;
      c.fillRect(i * 128, 0, 128, 64);
      for (let k = 0; k < 26; k++) {
        const w = 4 + kr.next() * 26;
        c.fillStyle = i % 2 ? `rgba(120,112,100,${0.08 + kr.next() * 0.3})` : `rgba(74,66,56,${0.05 + kr.next() * 0.28})`;
        c.fillRect(i * 128 + kr.next() * (128 - w), kr.next() * 60, w, 1 + kr.next() * 5);
      }
      c.fillStyle = 'rgba(28,24,20,0.85)';
      c.fillRect(i * 128, 0, 3, 64);
    }
    st.update();
    st.wrapU = Texture.WRAP_ADDRESSMODE;
    this.stripeMat = new PBRMaterial('kerb-stripe', scene);
    this.stripeMat.albedoTexture = st;
    this.stripeMat.roughness = 0.75;
    this.stripeMat.metallic = 0;
    mats.wetSurfaces.push(weather(this.stripeMat, { macro: 0.5, dust: 0.4, chip: 0.22, under: new Color3(0.24, 0.23, 0.21) }));

    // Grit swept to the road edge, and the soft darkening where walls meet the ground (both alpha strips, v = 0 at the wall).
    const strip = (name: string, draw: (c: CanvasRenderingContext2D) => void) => {
      const t = new DynamicTexture(name, { width: 256, height: 64 }, scene, true);
      const g = t.getContext() as unknown as CanvasRenderingContext2D;
      g.clearRect(0, 0, 256, 64);
      draw(g);
      t.update();
      t.hasAlpha = true;
      t.wrapU = Texture.WRAP_ADDRESSMODE;
      t.wrapV = Texture.CLAMP_ADDRESSMODE;
      return t;
    };
    const gr = createRng('grit', 'strip');
    const grit = strip('edge-grit', (g) => {
      const fade = g.createLinearGradient(0, 64, 0, 0);
      fade.addColorStop(0, 'rgba(70,58,44,0.8)');
      fade.addColorStop(0.12, 'rgba(128,106,78,0.62)');
      fade.addColorStop(1, 'rgba(140,118,88,0)');
      g.fillStyle = fade;
      g.fillRect(0, 0, 256, 64);
      for (let i = 0; i < 260; i++) {
        const far = gr.next() ** 2;
        g.fillStyle = `rgba(${150 + gr.next() * 40},${126 + gr.next() * 30},${92 + gr.next() * 24},${0.3 * (1 - far)})`;
        g.beginPath();
        g.ellipse(gr.next() * 256, 64 - far * 62, 2 + gr.next() * 9, 0.6 + gr.next() * 2, 0, 0, Math.PI * 2);
        g.fill();
      }
    });
    this.gritMat = new PBRMaterial('edge-grit', scene);
    this.gritMat.albedoTexture = grit;
    this.gritMat.useAlphaFromAlbedoTexture = true;
    this.gritMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    this.gritMat.roughness = 0.95;
    this.gritMat.metallic = 0;
    this.gritMat.zOffset = -1;
    this.gritMat.disableDepthWrite = true;
    mats.wetSurfaces.push(weather(this.gritMat, {}));
    this.contactMat = new StandardMaterial('edge-contact', scene);
    this.contactMat.opacityTexture = strip('edge-contact', (g) => {
      const fade = g.createLinearGradient(0, 64, 0, 0);
      fade.addColorStop(0, 'rgba(0,0,0,0.62)');
      fade.addColorStop(0.3, 'rgba(0,0,0,0.3)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fade;
      g.fillRect(0, 0, 256, 64);
    });
    this.contactMat.disableLighting = true;
    this.contactMat.emissiveColor = Color3.Black();
    this.contactMat.diffuseColor = Color3.Black();
    this.contactMat.specularColor = Color3.Black();
    this.contactMat.zOffset = -1;
    this.contactMat.disableDepthWrite = true;

    this.signMat = this.makeSignMat();
    this.railMat = this.makeRailMat();
    this.railed = roadside.map.id !== 'test';
    const lc: Record<SignalColor, Color3> = { R: new Color3(1, 0.12, 0.08), A: new Color3(1, 0.62, 0.05), G: new Color3(0.15, 1, 0.45) };
    const sm = (k: SignalColor, on: boolean) => {
      const m = new StandardMaterial(`sig-${k}-${on}`, scene);
      m.diffuseColor = on ? lc[k] : lc[k].scale(0.12);
      m.emissiveColor = on ? lc[k] : lc[k].scale(0.04);
      m.specularColor = new Color3(0.4, 0.4, 0.4);
      return m;
    };
    this.lampOn = { R: sm('R', true), A: sm('A', true), G: sm('G', true) };
    this.lampOff = { R: sm('R', false), A: sm('A', false), G: sm('G', false) };
    this.palmTpl = this.makePalm();
    this.signTpl = this.makeSpeedSign();
    this.tankTpl = MeshBuilder.CreateCylinder('tank-tpl', { height: 1.3, diameter: 1.2, tessellation: 10 }, scene);
    this.tankTpl.material = mats.darkMetal;
    this.tankTpl.setEnabled(false);
    // Signal head: dark housing with a visor, on a pole.
    this.headTpl = MeshBuilder.CreateBox('sig-head', { width: 0.42, height: 1.25, depth: 0.32 }, scene);
    this.headTpl.material = mats.darkMetal;
    this.headTpl.setEnabled(false);
    this.poleTpl = MeshBuilder.CreateCylinder('sig-pole', { height: 5.2, diameterTop: 0.12, diameterBottom: 0.16, tessellation: 8 }, scene);
    this.poleTpl.material = mats.metal;
    this.poleTpl.setEnabled(false);
    [this.lampTpl, this.twinLampTpl] = this.makeLamps();
  }

  /**
   * Original street lights: galvanised tapered pole with a slim head on a curved arm. Verges get one arm; medians get
   * the taller twin-arm pole seen all along OMR in the reference photos.
   */
  private makeLamps(): [Mesh[], Mesh[]] {
    const single = this.makeLamp();
    const twin = single.map((m, i) => {
      const half = m.clone(`${m.name}-a`, null, true, false)!;
      const other = m.clone(`${m.name}-b`, null, true, false)!;
      half.makeGeometryUnique();
      other.makeGeometryUnique();
      other.bakeTransformIntoVertices(Matrix.RotationY(Math.PI));
      const both = Mesh.MergeMeshes([half, other], true, true)!;
      if (i < 2) both.bakeTransformIntoVertices(Matrix.Scaling(1, 1.22, 1));
      both.name = `${m.name}-twin`;
      both.material = m.material;
      both.setEnabled(false);
      return both;
    });
    return [single, twin];
  }

  private makeLamp(): Mesh[] {
    const scene = this.scene;
    const pole = MeshBuilder.CreateCylinder('lamp-pole', { height: 9, diameterTop: 0.11, diameterBottom: 0.24, tessellation: 8 }, scene);
    pole.bakeTransformIntoVertices(Matrix.Translation(0, 4.5, 0));
    const arcPts: Vector3[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      arcPts.push(new Vector3(0, 8.6 + Math.sin(t * Math.PI * 0.5) * 0.55, t * 2.3));
    }
    const arm = MeshBuilder.CreateTube('lamp-arm', { path: arcPts, radius: 0.045, tessellation: 6 }, scene);
    const base = MeshBuilder.CreateCylinder('lamp-base', { height: 0.6, diameter: 0.38, tessellation: 8 }, scene);
    base.bakeTransformIntoVertices(Matrix.Translation(0, 0.3, 0));
    const head = MeshBuilder.CreateBox('lamp-head', { width: 0.36, height: 0.1, depth: 0.75 }, scene);
    head.bakeTransformIntoVertices(Matrix.Translation(0, 9.17, 2.55));
    const body = Mesh.MergeMeshes([pole, arm, base, head], true, true)!;
    body.material = this.mats.metal;
    body.setEnabled(false);
    const lens = MeshBuilder.CreatePlane('lamp-lens', { width: 0.3, height: 0.62 }, scene);
    lens.bakeTransformIntoVertices(Matrix.RotationX(Math.PI / 2).multiply(Matrix.Translation(0, 9.115, 2.55)));
    const lm = new StandardMaterial('lamp-lens', scene);
    lm.emissiveColor = new Color3(0.95, 0.97, 1);
    lm.diffuseColor = Color3.Black();
    lm.backFaceCulling = false;
    lens.material = lm;
    lens.setEnabled(false);
    this.bulb=lm;
    const spot=MeshBuilder.CreateGround('street-light',{width:13,height:24},scene);
    spot.bakeTransformIntoVertices(Matrix.Translation(0,.038,4));
    const glow=new DynamicTexture('street-glow',{width:128,height:128},scene,false);
    const pen=glow.getContext() as unknown as CanvasRenderingContext2D;
    const grad=pen.createRadialGradient(64,64,1,64,64,64);
    grad.addColorStop(0,'rgba(255,222,155,.84)');grad.addColorStop(.55,'rgba(255,198,128,.38)');grad.addColorStop(1,'rgba(255,188,112,0)');
    pen.fillStyle=grad;pen.fillRect(0,0,128,128);glow.update();glow.hasAlpha=true;
    this.pools=new StandardMaterial('light-pool',scene);this.pools.disableLighting=true;
    this.pools.emissiveTexture=glow;this.pools.opacityTexture=glow;this.pools.alpha=0;
    this.pools.disableDepthWrite=true;this.pools.alphaMode=1;spot.material=this.pools;spot.setEnabled(false);
    return [body,lens,spot];
  }

  /** Steel pedestrian railing: two rails and a post every bay, painted in worn municipal blue and white. */
  private makeRailMat() {
    const t = new DynamicTexture('railing', { width: 256, height: 128 }, this.scene, true);
    const c = t.getContext() as unknown as CanvasRenderingContext2D;
    c.clearRect(0, 0, 256, 128);
    const rail = (y: number, h: number, light: string, dark: string) => {
      c.fillStyle = dark;
      c.fillRect(0, y, 256, h);
      c.fillStyle = light;
      c.fillRect(0, y, 256, h * 0.55);
    };
    rail(6, 11, '#d6d9da', '#8d9396');
    rail(60, 9, '#d6d9da', '#8d9396');
    for (let x = 32; x < 256; x += 32) {
      c.fillStyle = '#a9b0b3';
      c.fillRect(x - 1.5, 12, 4, 116);
    }
    c.fillStyle = '#24508a';
    c.fillRect(0, 0, 10, 128);
    c.fillStyle = '#e8e8e4';
    c.fillRect(0, 26, 10, 22);
    c.fillRect(0, 78, 10, 22);
    t.update();
    t.hasAlpha = true;
    t.wrapU = Texture.WRAP_ADDRESSMODE;
    t.wrapV = Texture.CLAMP_ADDRESSMODE;
    t.anisotropicFilteringLevel = 4;
    const m = new StandardMaterial('railing', this.scene);
    m.twoSidedLighting = true;
    m.diffuseTexture = t;
    m.useAlphaFromDiffuseTexture = true;
    m.transparencyMode = StandardMaterial.MATERIAL_ALPHATEST;
    m.alphaCutOff = 0.35;
    m.specularColor = new Color3(0.12, 0.12, 0.12);
    m.emissiveColor = new Color3(0.08, 0.08, 0.08);
    m.backFaceCulling = false;
    return m;
  }

  private makeSignMat() {
    const t = new DynamicTexture('speed-sign', { width: 128, height: 128 }, this.scene, true);
    const c = t.getContext() as unknown as CanvasRenderingContext2D;
    c.clearRect(0, 0, 128, 128);
    c.fillStyle = '#d21f26';
    c.beginPath();
    c.arc(64, 64, 62, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(64, 64, 48, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#111';
    c.font = 'bold 50px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText('50', 64, 82);
    t.update();
    t.hasAlpha = true;
    const m = new StandardMaterial('sign-mat', this.scene);
    m.diffuseTexture = t;
    m.useAlphaFromDiffuseTexture = true;
    m.emissiveColor = new Color3(0.25, 0.25, 0.25);
    m.backFaceCulling = false;
    return m;
  }

  /** Original procedural coconut palm: curved tapered trunk + alpha-textured fronds. */
  private makePalm(): Mesh[] {
    const scene = this.scene;
    const path: Vector3[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      path.push(new Vector3(Math.sin(t * 1.2) * 0.9, t * 9, 0));
    }
    const trunk = MeshBuilder.CreateTube('palm-trunk', { path, radiusFunction: (i) => 0.24 - i * 0.012, tessellation: 7, cap: Mesh.NO_CAP }, scene);
    trunk.material = this.mats.palmTrunk;
    trunk.setEnabled(false);
    const top = path[path.length - 1]!;
    const fronds: Mesh[] = [];
    // Drooping, tapered fronds (ribbons) radiating from the crown.
    for (let i = 0; i < 11; i++) {
      const yaw = (i / 11) * Math.PI * 2 + (i % 2) * 0.2;
      const dx = Math.sin(yaw);
      const dz = Math.cos(yaw);
      const len = 3.6 + (i % 3) * 0.5;
      const rise = 0.9 - (i % 4) * 0.25;
      const left: Vector3[] = [];
      const right: Vector3[] = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        const w = 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + 0.05;
        const c = new Vector3(top.x + dx * len * t, top.y + rise * t - 2.6 * t * t, top.z + dz * len * t);
        // leaflets angle down from the rib (V-shape)
        left.push(c.add(new Vector3(-dz * w, -0.25 * w, dx * w)));
        right.push(c.add(new Vector3(dz * w, -0.25 * w, -dx * w)));
      }
      fronds.push(MeshBuilder.CreateRibbon('frond', { pathArray: [left, right], sideOrientation: Mesh.DOUBLESIDE }, scene));
    }
    const crown = Mesh.MergeMeshes(fronds, true, true)!;
    crown.material = this.mats.palmLeaf;
    crown.setEnabled(false);
    return [trunk, crown];
  }

  private makeSpeedSign(): Mesh[] {
    const pole = MeshBuilder.CreateCylinder('sign-pole', { height: 2.6, diameter: 0.07, tessellation: 6 }, this.scene);
    pole.bakeTransformIntoVertices(Matrix.Translation(0, 1.3, 0));
    pole.material = this.mats.metal;
    pole.setEnabled(false);
    const disc = MeshBuilder.CreatePlane('sign-disc', { size: 0.75 }, this.scene);
    disc.bakeTransformIntoVertices(Matrix.Translation(0, 2.75, 0));
    disc.material = this.signMat;
    disc.setEnabled(false);
    return [pole, disc];
  }

  /** Sub-ranges [s0,s1] of a strip (lateral o0..o1 along the trimmed segment) that don't intrude on other roads or a divider. */
  private clipRanges(ax: number, az: number, fx: number, fz: number, seg: number, o0: number, o1: number, own: number): [number, number][] {
    const out: [number, number][] = [];
    const step = 3;
    let start = -1;
    for (let s = 0; s <= seg + 0.001; s += step) {
      const ss = Math.min(s, seg);
      let ok = true;
      for (const o of [o0, (o0 + o1) / 2, o1]) {
        const px = ax + fx * ss - fz * o;
        const pz = az + fz * ss + fx * o;
        if (!this.roadside.clearOf(px, pz, own, 0.15) || (o < 0 && this.net.edges[own]!.oneway && this.roadside.inDivider(px, pz))) {
          ok = false;
          break;
        }
      }
      if (ok && start < 0) start = ss;
      if (!ok && start >= 0) {
        if (ss - step - start > 1) out.push([start, ss - step]);
        start = -1;
      }
    }
    if (start >= 0 && seg - start > 1) out.push([start, seg]);
    return out;
  }

  buildCell(key: string): CellContent {
    const net = this.net;
    const scene = this.scene;
    const mats = this.mats;
    const road = new Geo();
    road.col = [];
    const white = new Geo();
    const yellow = new Geo();
    const kerbTop = new Geo();
    const kerbFace = new Geo();
    const path = new Geo();
    const median = new Geo();
    const divider = new Geo();
    const railing = new Geo();
    const grit = new Geo();
    const contact = new Geo();
    const lampM: number[] = [];
    const twinM: number[] = [];
    const palmM: number[] = [];
    const signM: number[] = [];
    const edges = this.cellEdges.get(key) ?? [];
    const nodes = this.cellNodes.get(key) ?? [];
    const lw = net.laneWidth;

    for (const id of edges) {
      const e = net.edges[id]!;
      const A = net.nodes[e.a]!;
      const B = net.nodes[e.b]!;
      const L = e.length;
      if (L < 0.5) continue;
      const fx = (B.x - A.x) / L;
      const fz = (B.z - A.z) / L;
      const hw = e.halfWidth;
      if (e.cls <= 3 && L > 6 && e.lanes > 0) {
        // Soft rubber wear follows each driving lane, fading into the road edges.
        const count = e.oneway ? e.lanes : 2 * e.lanes;
        const width = Math.min(lw, (hw * 2) / count);
        const edge = count * width / 2;
        const band = (a: number, b: number, left: number, right: number) => {
          road.strip(A.x, A.z, B.x, B.z, a, b, Y.road, 5);
          for (const v of [left, left, right, right]) road.col!.push(v, v, v, 1);
        };
        if (edge < hw) band(-hw, -edge, 0.69, 1);
        for (let k = 0; k < count; k++) {
          const a = -edge + k * width;
          band(a, a + width * 0.26, 1, 0.74);
          band(a + width * 0.26, a + width * 0.5, 0.74, 1);
          band(a + width * 0.5, a + width * 0.74, 1, 0.74);
          band(a + width * 0.74, a + width, 0.74, 1);
        }
        if (edge < hw) band(edge, hw, 1, 0.69);
      } else {
        road.strip(A.x, A.z, B.x, B.z, -hw, hw, Y.road, 5);
        for (let i = 0; i < 4; i++) road.col!.push(1, 1, 1, 1);
      }
      const t0 = this.roadside.trim(e.a, L);
      const t1 = this.roadside.trim(e.b, L);
      if (L - t0 - t1 < 2) continue;
      const ax = A.x + fx * t0;
      const az = A.z + fz * t0;
      const bx = A.x + fx * (L - t1);
      const bz = A.z + fz * (L - t1);
      const seg = L - t0 - t1;
      const solid = (g: Geo, off: number, w = 0.12) => g.strip(ax, az, bx, bz, off - w / 2, off + w / 2, Y.mark, 4);
      const dashed = (g: Geo, off: number, dash = 3, gap = 4.5) => {
        for (let s = 1; s + dash < seg; s += dash + gap) {
          const x0 = ax + fx * s;
          const z0 = az + fz * s;
          g.strip(x0, z0, x0 + fx * dash, z0 + fz * dash, off - 0.06, off + 0.06, Y.mark, 4);
        }
      };
      const major = e.cls <= 2;
      // --- markings (keep-left; left of travel a→b is +offset) ---
      if (e.oneway) {
        const half = (e.lanes * lw) / 2;
        for (let k = 1; k < e.lanes; k++) dashed(white, -half + k * lw);
        if (major || (e.cls <= 4 && e.lanes === 1)) {
          solid(white, half - 0.2); // left (kerb) edge line
          solid(white, -half + 0.2); // right (median) edge line
        }
      } else {
        if (e.cls <= 1 && e.lanes >= 2) (solid(yellow, 0.12, 0.12), solid(yellow, -0.12, 0.12));
        else dashed(white, 0, 3, 3);
        for (let k = 1; k < e.lanes; k++) (dashed(white, k * lw), dashed(white, -k * lw));
        if (major && hw - e.lanes * lw > -0.4) (solid(white, hw - 0.25), solid(white, -hw + 0.25));
      }
      // --- kerbs / footpaths / median (clipped wherever they would intrude on another carriageway) ---
      const along = (r: [number, number]): [number, number, number, number] => [ax + fx * r[0], az + fz * r[0], ax + fx * r[1], az + fz * r[1]];
      for (const side of [1, -1]) {
        const o = side * hw;
        if (e.cls === 0) continue; // motorway: no footpath, verge only
        const inner = o;
        const outer = o + side * 0.3;
        const hasPath = e.cls <= 4;
        const far = hasPath ? o + side * 3.1 : outer;
        for (const r of this.clipRanges(ax, az, fx, fz, seg, Math.min(inner, far), Math.max(inner, far), id)) {
          const [x0, z0, x1, z1] = along(r);
          kerbTop.strip(x0, z0, x1, z1, Math.min(inner, outer), Math.max(inner, outer), Y.kerb, 4.8, true);
          // v = 0 must sit against the kerb, so the strip runs the other way round on the right-hand side
          if (side < 0) grit.strip(x0, z0, x1, z1, inner, inner + 0.9, Y.road + 0.006, 6, true);
          else grit.strip(x1, z1, x0, z0, -inner, -inner + 0.9, Y.road + 0.006, 6, true);
          kerbFace.wall(...wallPts(x0, z0, x1, z1, inner, side < 0), Y.road, Y.kerb, 4.8, 1);
          if (hasPath) {
            path.strip(x0, z0, x1, z1, Math.min(outer, far), Math.max(outer, far), Y.path, 2.4);
            path.wall(...wallPts(x0, z0, x1, z1, far, side > 0), Y.ground, Y.path, 2.4, 2.4);
          }
        }
      }
      // --- street furniture, dividers and railings: exactly what the cars collide with (shared `Roadside`) ---
      const f = this.roadside.furniture(id);
      const stand = (m: number[], p: Post, k = 1) =>
        Matrix.Compose(new Vector3(k, k, k), Quaternion.RotationYawPitchRoll(p.yaw, 0, 0), new Vector3(p.x, Y.path, p.z)).asArray().forEach((v) => m.push(v));
      for (const p of f.lamps) stand(lampM, p);
      for (const p of f.twins) stand(twinM, p);
      for (const p of f.signs) stand(signM, p);
      for (const p of f.palms) stand(palmM, p, p.s);
    }
    for (const id of edges) {
      const e = net.edges[id]!;
      if (e.length < 0.5) continue;
      const A = net.nodes[e.a]!;
      const B = net.nodes[e.b]!;
      const fx = (B.x - A.x) / e.length;
      const fz = (B.z - A.z) / e.length;
      const parts = this.roadside.dividers(id);
      parts.forEach((p, i) => {
        // Close together: a painted concrete barrier. Further apart: a raised median between two kerbs.
        const wide = p.half > 0.5;
        const top = wide ? Y.median : BARRIER;
        const u = i * 0.83;
        for (const flip of [false, true]) divider.wall(...wallPts(p.ax, p.az, p.bx, p.bz, flip ? -p.half : p.half, flip), Y.road, top, 4.8, 1, u);
        (wide ? median : divider).strip(p.ax, p.az, p.bx, p.bz, -p.half, p.half, top, wide ? 3 : 4.8, !wide);
        const before = parts[i - 1];
        const after = parts[i + 1];
        const cap = (x: number, z: number, hx: number, hz: number) => divider.wall(x - hz * p.half, z + hx * p.half, x + hz * p.half, z - hx * p.half, Y.road, top, 4.8, 1);
        const len = Math.hypot(p.bx - p.ax, p.bz - p.az) || 1;
        const [hx, hz] = [(p.bx - p.ax) / len, (p.bz - p.az) / len];
        if (!before || before.bx !== p.ax || before.bz !== p.az) cap(p.ax, p.az, -hx, -hz);
        if (!after || after.ax !== p.bx || after.az !== p.bz) cap(p.bx, p.bz, hx, hz);
      });
      if (this.railed)
        for (const side of [1, -1] as const)
          for (const [s0, s1] of this.roadside.railing(id, side)) {
            const off = side * (e.halfWidth + RAILING);
            railing.wall(...wallPts(A.x + fx * s0, A.z + fz * s0, A.x + fx * s1, A.z + fz * s1, off, false), RAIL.y0, RAIL.y1, RAIL.bay, 1);
            const n = railing.uv.length;
            // the texture spans the railing's height exactly
            railing.uv[n - 7] = railing.uv[n - 5] = 0;
            railing.uv[n - 3] = railing.uv[n - 1] = 1;
          }
    }

    // --- junction surfaces, stop lines and zebra crossings ---
    const heads: SignalCell['heads'] = [];
    for (const nid of nodes) {
      const n = net.nodes[nid]!;
      const deg = this.roadside.degree(nid);
      if (!deg) continue;
      const r = deg >= 3 || n.signal ? Math.max(n.radius, this.roadside.maxHalf(nid)) : this.roadside.maxHalf(nid);
      const ring: [number, number][] = [];
      for (let i = 0; i < 16; i++) ring.push([n.x + Math.sin((i * Math.PI) / 8) * r, n.z + Math.cos((i * Math.PI) / 8) * r]);
      road.flat(ring, Y.road, 6);
      if (!n.signal) continue;
      for (const a of this.roadside.crossings.get(nid) ?? []) {
        if (a.line) white.strip(a.x - a.hx * 0.25, a.z - a.hz * 0.25, a.x + a.hx * 0.25, a.z + a.hz * 0.25, a.o0, a.o1, Y.mark, 4);
        const zx = a.x + a.hx * CROSSING.gap;
        const zz = a.z + a.hz * CROSSING.gap;
        for (const o of a.stripes) white.strip(zx, zz, zx + a.hx * CROSSING.depth, zz + a.hz * CROSSING.depth, o, o + CROSSING.stripe, Y.mark, 4);
        if (a.pole) heads.push({ node: nid, heading: a.heading, x: a.pole.x, z: a.pole.z });
      }
    }

    const meshes: Mesh[] = [];
    const detail: Mesh[] = [];
    const add = (g: Geo, name: string, mat: import('@babylonjs/core').Material, receive = true) => {
      const m = g.toMesh(`${name}-${key}`, scene, mat);
      if (m) (m.receiveShadows = receive), meshes.push(m);
      return m;
    };
    while (road.col.length < (road.pos.length / 3) * 4) road.col.push(1, 1, 1, 1);
    add(road, 'road', mats.asphalt);
    add(white, 'mark-w', mats.paintWhite);
    add(yellow, 'mark-y', mats.paintYellow);
    add(kerbTop, 'kerb', this.stripeMat);
    add(kerbFace, 'kerbface', this.stripeMat);
    add(median, 'median', mats.median);
    add(divider, 'divider', this.stripeMat);
    add(railing, 'railing', this.railMat, false);

    // --- buildings (exactly the server's collision boxes) ---
    const [cx, cz] = key.split(',').map(Number) as [number, number];
    const list: Building[] = [];
    if (this.procedural) {
      const b0x = Math.floor((cx * CELL) / BUILDING_CELL);
      const b0z = Math.floor((cz * CELL) / BUILDING_CELL);
      const k = CELL / BUILDING_CELL;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) list.push(...this.procedural.cell(b0x + i, b0z + j));
    } else for (const b of this.fixedBuildings) if (Math.floor(b.x / CELL) === cx && Math.floor(b.z / CELL) === cz) list.push(b);
    const f = mats.facades;
    const groups = { tower: new Geo(), glass: new Geo(), office: new Geo(), apt: new Geo(), plaster: new Geo() };
    const roof = new Geo();
    const tankM: number[] = [];
    for (const b of list) {
      if(b.tone<0)continue; // rendered by ChennaiLandmarks
      const pick = (b.tone * 997) % 1;
      const yaw = b.rot ?? 0;
      if (b.h >= 28) (pick < 0.5 ? groups.tower : groups.glass).box(b.x, b.z, b.w, b.d, Y.ground, b.h, yaw, 13, 13, 8, undefined, roof);
      else if (b.h >= 14) (pick < 0.6 ? groups.office : groups.apt).box(b.x, b.z, b.w, b.d, Y.ground, b.h, yaw, pick < 0.6 ? 10 : 13, pick < 0.6 ? 10 : 13, 8, undefined, roof);
      else {
        const c = this.street.wallColour(b);
        groups.plaster.box(b.x, b.z, b.w, b.d, Y.ground, b.h, yaw, 8, 6.4, 8, c, roof);
        // black water tank on the roof — a Chennai skyline staple
        if (pick < 0.7) Matrix.Translation(b.x + (pick - 0.35) * b.w * 0.6, b.h + 0.65, b.z).asArray().forEach((v) => tankM.push(v));
      }
    }
    const street = this.street.build(key, list, edges, path);
    add(path, 'path', mats.pavers);
    const rec = (m: Mesh | null) => m;
    rec(add(groups.tower, 'b-tower', f.glassTower));
    rec(add(groups.glass, 'b-glass', f.glassOffice));
    rec(add(groups.office, 'b-office', f.office));
    rec(add(groups.apt, 'b-apt', f.apartment));
    const pl = add(groups.plaster, 'b-plaster', f.plaster);
    if (pl) pl.useVertexColors = true;
    add(roof, 'roof', mats.roof);

    for (const b of list) {
      if (b.tone < 0) continue;
      const cs = Math.cos(b.rot ?? 0);
      const sn = Math.sin(b.rot ?? 0);
      const corner = (lx: number, lz: number): [number, number] => [b.x + lx * cs + lz * sn, b.z - lx * sn + lz * cs];
      contact.skirt([corner(-b.w / 2, -b.d / 2), corner(-b.w / 2, b.d / 2), corner(b.w / 2, b.d / 2), corner(b.w / 2, -b.d / 2)], Math.min(3.5, 1 + b.h * 0.08), Y.ground + 0.02);
    }
    // Only drawn near the camera, like the street furniture: they are invisible at a distance.
    for (const m of [grit.toMesh(`edge-grit-${key}`, scene, this.gritMat), contact.toMesh(`edge-contact-${key}`, scene, this.contactMat)]) if (m) detail.push(m);

    detail.push(...street.near);

    // --- instanced detail ---
    const inst = (tpl: Mesh, m: number[], name: string) => {
      if (!m.length) return;
      const c = tpl.clone(`${name}-${key}`, null, true, false)!;
      // Per-cell instance matrices must not replace the buffers of earlier clones.
      c.makeGeometryUnique();
      c.setEnabled(true);
      c.thinInstanceSetBuffer('matrix', new Float32Array(m), 16, true);
      c.isPickable = false;
      c.alwaysSelectAsActiveMesh = false;
      c.thinInstanceRefreshBoundingInfo(false);
      // Signal supports and illuminated lenses should share the same visibility.
      (name.startsWith('sig-') ? meshes : detail).push(c);
    };
    for (const t of this.lampTpl) inst(t, lampM, t.name);
    for (const t of this.twinLampTpl) inst(t, twinM, t.name);
    for (const t of this.palmTpl) inst(t, palmM, t.name);
    for (const t of this.signTpl) inst(t, signM, t.name);
    inst(this.tankTpl, tankM, 'tank');

    // --- traffic signals ---
    let signals: SignalCell | null = null;
    if (heads.length) {
      const poleM: number[] = [];
      const headM: number[] = [];
      for (const h of heads) {
        Matrix.Translation(h.x, 2.6, h.z).asArray().forEach((v) => poleM.push(v));
        Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll(h.heading, 0, 0), new Vector3(h.x, 5.0, h.z)).asArray().forEach((v) => headM.push(v));
      }
      inst(this.poleTpl, poleM, 'sig-pole');
      inst(this.headTpl, headM, 'sig-head');
      const lamps = {} as SignalCell['lamps'];
      for (const c of ['R', 'A', 'G'] as SignalColor[]) {
        const mk = (on: boolean) => {
          const l = MeshBuilder.CreateSphere(`lamp-${key}-${c}-${on}`, { diameter: 0.26, segments: 6 }, scene);
          l.material = on ? this.lampOn[c] : this.lampOff[c];
          l.isPickable = false;
          meshes.push(l);
          return l;
        };
        lamps[c] = { on: mk(true), off: mk(false) };
      }
      signals = { heads, lamps, state: '' };
    }
    return { meshes, detail, street, signals };
  }
}

/** Points for a wall along a segment at lateral offset `off`; `flip` swaps direction so the face points outward. */
function wallPts(ax: number, az: number, bx: number, bz: number, off: number, flip: boolean): [number, number, number, number] {
  const L = Math.hypot(bx - ax, bz - az) || 1;
  const lx = -(bz - az) / L;
  const lz = (bx - ax) / L;
  const p0: [number, number] = [ax + lx * off, az + lz * off];
  const p1: [number, number] = [bx + lx * off, bz + lz * off];
  return flip ? [p1[0], p1[1], p0[0], p0[1]] : [p0[0], p0[1], p1[0], p1[1]];
}

export { VertexData };
