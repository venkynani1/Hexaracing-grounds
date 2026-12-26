/**
 * Original vehicle bodies for ambient traffic: the models of `TRAFFIC_MODELS`, from the proportions of what is on
 * OMR in the reference photos. Everything is lofted or extruded in metres to the model's real size, front towards +Z,
 * wheels on y = 0, driver on the right. No badges, no manufacturer-specific styling, no real operator's livery.
 */
import { Mesh, MeshBuilder, Vector3, VertexData, type Scene } from '@babylonjs/core';
import type { TrafficModel } from '@redline/shared';

export type Rgb = [number, number, number];
/** What a part is made of (see `TrafficLook`). `own` and `cloth` take the colour of the individual vehicle or rider. */
export const Surface = { paint: 0, glass: 1, matte: 2, headlamp: 3, tail: 4, metal: 5, indicator: 6, own: 7, cloth: 8, beacon: 9 } as const;
export type SurfaceKind = (typeof Surface)[keyof typeof Surface];
export interface Part {
  mesh: Mesh;
  color: Rgb;
  kind: SurfaceKind;
  /**
   * Turning parts: axle height (= wheel radius), axle z, and the wheel's x if it steers.
   * Glass: head height, head z, head x of the driver; or head height, row spacing, 0 for rows of passengers.
   */
  info?: [number, number, number];
}

const vec = (x: number, y: number, z: number) => new Vector3(x, y, z);

const RUBBER: Rgb = [0.022, 0.022, 0.023];
const TRIM: Rgb = [0.03, 0.03, 0.032];
const GLASS: Rgb = [0.018, 0.024, 0.03];
const STEEL: Rgb = [0.42, 0.43, 0.45];
const LAMP: Rgb = [0.82, 0.82, 0.78];
const TAIL: Rgb = [0.42, 0.015, 0.012];
const AMBER: Rgb = [0.6, 0.2, 0.01];
const WHITE: Rgb = [1, 1, 1];
const PLATE_WHITE: Rgb = [0.75, 0.75, 0.72];
const PLATE_YELLOW: Rgb = [0.8, 0.5, 0.03];

/** Surface through a row of cross-sections (each a list of [x, y] at its z, right side → over the top → left side). */
function loft(scene: Scene, sections: { z: number; pts: [number, number][] }[], opts: { crease?: boolean; caps?: boolean } = {}): Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = sections[0]!.pts.length;
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  if (opts.crease) {
    // Every strip owns its vertices: hard edges around the section, smooth along the length.
    for (let j = 0; j + 1 < n; j++) {
      const base = pos.length / 3;
      for (const s of sections) pos.push(...s.pts[j]!, s.z, ...s.pts[j + 1]!, s.z);
      for (let i = 0; i + 1 < sections.length; i++) quad(base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
    }
  } else {
    for (const s of sections) for (const [x, y] of s.pts) pos.push(x, y, s.z);
    for (let i = 0; i + 1 < sections.length; i++) for (let j = 0; j + 1 < n; j++) quad(i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j);
  }
  if (opts.caps !== false)
    for (const [s, flip] of [[sections[0]!, false], [sections[sections.length - 1]!, true]] as const) {
      const base = pos.length / 3;
      for (const [x, y] of s.pts) pos.push(x, y, s.z);
      for (let j = 1; j + 1 < n; j++) flip ? idx.push(base, base + j, base + j + 1) : idx.push(base, base + j + 1, base + j);
    }
  const nrm: number[] = [];
  VertexData.ComputeNormals(pos, idx, nrm);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.normals = nrm;
  vd.uvs = new Array((pos.length / 3) * 2).fill(0);
  const m = new Mesh('loft', scene);
  vd.applyToMesh(m);
  return m;
}

/** Rounded car-body section: sill, flank, shoulder, crowned top. */
const shell = (w: number, y0: number, y1: number): [number, number][] => {
  const h = y1 - y0;
  const right: [number, number][] = [
    [w * 0.86, y0],
    [w * 0.97, y0 + h * 0.12],
    [w, y0 + h * 0.42],
    [w * 0.985, y0 + h * 0.74],
    [w * 0.93, y0 + h * 0.93],
    [w * 0.78, y1],
    [w * 0.4, y1 + 0.018],
  ];
  return [...right, ...right.slice().reverse().map(([x, y]): [number, number] => [-x, y])];
};
/** Box section with softened corners. */
const slab = (w: number, y0: number, y1: number, r: number): [number, number][] => {
  const right: [number, number][] = [
    [w - r, y0],
    [w, y0 + r],
    [w, y1 - r],
    [w - r * 0.3, y1 - r * 0.3],
    [w - r, y1],
  ];
  return [...right, ...right.slice().reverse().map(([x, y]): [number, number] => [-x, y])];
};
const mirror = (pts: [number, number][]): [number, number][] => [...pts, ...pts.slice().reverse().map(([x, y]): [number, number] => [-x, y])];

class Builder {
  readonly parts: Part[] = [];
  constructor(readonly scene: Scene) {}
  add(mesh: Mesh, color: Rgb, kind: SurfaceKind = Surface.paint, info?: Part['info']) {
    this.parts.push({ mesh, color, kind, info });
    return mesh;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: Rgb, kind: SurfaceKind = Surface.paint) {
    const m = MeshBuilder.CreateBox('p', { width: w, height: h, depth: d }, this.scene);
    m.position.set(x, y, z);
    return this.add(m, color, kind);
  }
  extrude(w: number, y0: number, y1: number, z0: number, z1: number, r: number, color: Rgb, kind: SurfaceKind = Surface.paint) {
    return this.add(loft(this.scene, [{ z: z1, pts: slab(w, y0, y1, r) }, { z: z0, pts: slab(w, y0, y1, r) }], { crease: true }), color, kind);
  }
  disc(r: number, w: number, x: number, y: number, z: number, color: Rgb, kind: SurfaceKind, seg = 18) {
    const m = MeshBuilder.CreateCylinder('w', { diameter: r * 2, height: w, tessellation: seg }, this.scene);
    m.rotation.z = Math.PI / 2;
    m.position.set(x, y, z);
    return this.add(m, color, kind);
  }
  /** Tyre and spoked rim that turn, and the dark arch behind them. `x` = outer face of the tyre. */
  wheel(r: number, w: number, x: number, z: number, opts: { arch?: boolean; steer?: boolean } = {}) {
    const s = Math.sign(x) || 1;
    if (opts.arch) this.disc(r * 1.17, 0.12, x - s * 0.072, r * 1.17 + 0.01, z, [0.006, 0.006, 0.006], Surface.matte);
    const mid = x - (s * w) / 2;
    const from = this.parts.length;
    this.disc(r, w, mid, r, z, RUBBER, Surface.matte, 22);
    // Bright rim edge, and the dark barrel seen between the spokes.
    this.disc(r * 0.68, 0.016, x + s * 0.001, r, z, STEEL, Surface.metal, 16);
    this.disc(r * 0.6, 0.02, x + s * 0.003, r, z, [0.012, 0.012, 0.013], Surface.matte, 14);
    this.spokes(r * 0.62, 5, x + s * 0.014, r, z);
    this.disc(r * 0.17, 0.035, x + s * 0.012, r, z, STEEL, Surface.metal, 8);
    this.turning(from, r, z, opts.steer ? mid : 0);
  }
  spokes(len: number, n: number, x: number, y: number, z: number) {
    for (let i = 0; i < n; i++) {
      const m = MeshBuilder.CreateBox('s', { width: 0.012, height: len, depth: len * 0.3 }, this.scene);
      const a = (i / n) * Math.PI * 2;
      m.rotation.x = a;
      m.position.set(x, y + (Math.cos(a) * len) / 2, z + (Math.sin(a) * len) / 2);
      this.add(m, STEEL, Surface.metal);
    }
  }
  /** Everything added since `from` turns with the wheel. */
  turning(from: number, r: number, z: number, steerX: number) {
    for (const p of this.parts.slice(from)) p.info = [r, z, steerX];
  }
  indicators(x: number, y: number, z0: number, z1: number, w = 0.1, h = 0.07) {
    for (const s of [1, -1]) for (const z of [z0, z1]) this.box(w, h, 0.05, s * x, y, z, AMBER, Surface.indicator);
  }
  limb(a: [number, number, number], b: [number, number, number], radius: number, color: Rgb, kind: SurfaceKind = Surface.matte) {
    const m = MeshBuilder.CreateTube('l', { path: [vec(...a), vec(...b)], radius, tessellation: 5, cap: Mesh.CAP_ALL }, this.scene);
    return this.add(m, color, kind);
  }
  ball(r: number, x: number, y: number, z: number, color: Rgb, kind: SurfaceKind = Surface.paint) {
    const m = MeshBuilder.CreateSphere('h', { diameter: r * 2, segments: 3 }, this.scene);
    m.position.set(x, y, z);
    return this.add(m, color, kind);
  }
}

interface CarSpec {
  /** [z, half width, underside, top] nose → tail */
  body: [number, number, number, number][];
  /** [z, half width at the belt, half width at the roof, belt height, roof height] windscreen base → tail */
  cabin: [number, number, number, number, number][];
  axles: [number, number];
  wheel: number;
  pillars: number[];
}
type Shape = 'sedan' | 'hatch' | 'carrier' | 'suv' | 'offroad' | 'micro';
const SHAPES: Record<Shape, CarSpec> = {
  sedan: {
    body: [[2.25, 0.6, 0.34, 0.6], [2.18, 0.76, 0.25, 0.68], [1.95, 0.85, 0.2, 0.76], [1.4, 0.89, 0.18, 0.85], [0.9, 0.9, 0.18, 0.92], [-0.6, 0.9, 0.18, 0.96], [-1.6, 0.89, 0.19, 0.99], [-2.05, 0.85, 0.22, 0.97], [-2.2, 0.78, 0.28, 0.9], [-2.25, 0.68, 0.36, 0.72]],
    cabin: [[1.02, 0.78, 0.72, 0.9, 0.92], [0.28, 0.82, 0.6, 0.93, 1.42], [-0.2, 0.83, 0.62, 0.95, 1.47], [-0.85, 0.82, 0.61, 0.96, 1.45], [-1.62, 0.76, 0.66, 0.96, 1.0]],
    axles: [1.38, -1.3],
    wheel: 0.31,
    pillars: [-0.28],
  },
  hatch: {
    body: [[2.2, 0.6, 0.36, 0.64], [2.13, 0.77, 0.26, 0.74], [1.9, 0.86, 0.21, 0.83], [1.4, 0.89, 0.19, 0.92], [1, 0.9, 0.19, 0.97], [-0.8, 0.9, 0.19, 1.02], [-1.8, 0.88, 0.2, 1.05], [-2.1, 0.83, 0.26, 1.02], [-2.2, 0.72, 0.36, 0.86]],
    cabin: [[1.18, 0.78, 0.72, 0.95, 0.97], [0.5, 0.82, 0.62, 0.98, 1.46], [-0.2, 0.83, 0.64, 1, 1.52], [-1.5, 0.81, 0.62, 1.03, 1.47], [-2.02, 0.75, 0.64, 1.03, 1.08]],
    axles: [1.35, -1.32],
    wheel: 0.3,
    pillars: [-0.1, -1.05],
  },
  carrier: {
    body: [[2.25, 0.64, 0.36, 0.74], [2.18, 0.8, 0.28, 0.87], [1.95, 0.87, 0.23, 0.96], [1.5, 0.9, 0.21, 1.04], [1.1, 0.9, 0.21, 1.08], [-1, 0.9, 0.21, 1.1], [-2, 0.89, 0.23, 1.1], [-2.2, 0.85, 0.28, 1.06], [-2.25, 0.78, 0.38, 0.9]],
    cabin: [[1.42, 0.8, 0.74, 1.04, 1.07], [0.72, 0.83, 0.66, 1.07, 1.64], [0, 0.84, 0.69, 1.08, 1.74], [-1.75, 0.83, 0.68, 1.08, 1.72], [-2.18, 0.79, 0.7, 1.08, 1.14]],
    axles: [1.42, -1.35],
    wheel: 0.33,
    pillars: [0.1, -0.85],
  },
  suv: {
    body: [[2.25, 0.68, 0.42, 0.86], [2.18, 0.82, 0.33, 0.98], [1.95, 0.88, 0.29, 1.04], [1.4, 0.9, 0.27, 1.08], [1, 0.9, 0.27, 1.1], [-1.9, 0.9, 0.27, 1.14], [-2.15, 0.88, 0.31, 1.12], [-2.25, 0.82, 0.42, 0.98]],
    cabin: [[1.04, 0.8, 0.76, 1.08, 1.1], [0.42, 0.83, 0.7, 1.1, 1.64], [0, 0.84, 0.72, 1.12, 1.72], [-1.8, 0.83, 0.71, 1.14, 1.68], [-2.12, 0.81, 0.74, 1.14, 1.2]],
    axles: [1.38, -1.35],
    wheel: 0.36,
    pillars: [-0.1, -1.05],
  },
  offroad: {
    body: [[2.25, 0.74, 0.5, 1], [2.2, 0.8, 0.42, 1.08], [1.9, 0.86, 0.36, 1.11], [1, 0.88, 0.34, 1.12], [-1.95, 0.9, 0.34, 1.14], [-2.12, 0.88, 0.38, 1.12], [-2.25, 0.84, 0.46, 1.04]],
    cabin: [[0.86, 0.8, 0.79, 1.1, 1.12], [0.56, 0.82, 0.77, 1.1, 1.74], [0, 0.83, 0.77, 1.12, 1.8], [-1.95, 0.83, 0.77, 1.12, 1.78], [-2.1, 0.82, 0.78, 1.12, 1.2]],
    axles: [1.42, -1.3],
    wheel: 0.39,
    pillars: [-0.2],
  },
  micro: {
    body: [[2.25, 0.72, 0.36, 0.86], [2.18, 0.84, 0.28, 0.95], [1.85, 0.89, 0.24, 1], [1.1, 0.9, 0.24, 1.02], [-2.05, 0.9, 0.24, 1.04], [-2.25, 0.85, 0.34, 0.96]],
    cabin: [[2.1, 0.81, 0.74, 0.96, 1], [1.45, 0.83, 0.73, 1, 1.68], [0.8, 0.84, 0.75, 1.02, 1.8], [-1.95, 0.84, 0.74, 1.03, 1.78], [-2.2, 0.81, 0.76, 1.03, 1.1]],
    axles: [1.45, -1.4],
    wheel: 0.32,
    pillars: [0.75, -0.5],
  },
};

interface CarLook {
  shape: Shape;
  height: number;
  /** wheel radius */
  wheel?: number;
  /** black plastic round the wheels and sills */
  cladding?: boolean;
  rails?: boolean;
  spare?: boolean;
  spoiler?: boolean;
  /** roof in a second colour */
  roof?: Rgb;
  /** loaded luggage rack */
  rack?: boolean;
  /** hire vehicle: yellow plates */
  hire?: boolean;
  /** cargo sides instead of rear windows */
  panel?: boolean;
  lamps?: 'wrap' | 'round' | 'strip';
}
const CARS: Record<string, CarLook> = {
  'hatch-city': { shape: 'hatch', height: 1.47, wheel: 0.26, lamps: 'round' },
  'hatch-tall': { shape: 'hatch', height: 1.67, wheel: 0.28 },
  'hatch-family': { shape: 'hatch', height: 1.53, wheel: 0.3, roof: [0.02, 0.02, 0.022] },
  'hatch-sport': { shape: 'hatch', height: 1.5, wheel: 0.32, spoiler: true, lamps: 'strip' },
  'hatch-crossover': { shape: 'hatch', height: 1.57, wheel: 0.33, cladding: true, rails: true },
  'hatch-old': { shape: 'micro', height: 1.4, wheel: 0.25, lamps: 'round' },
  'sedan-compact': { shape: 'sedan', height: 1.51, wheel: 0.29 },
  'sedan-mid': { shape: 'sedan', height: 1.49, wheel: 0.31 },
  'sedan-executive': { shape: 'sedan', height: 1.46, wheel: 0.34, lamps: 'strip' },
  'sedan-taxi': { shape: 'sedan', height: 1.51, wheel: 0.29, hire: true },
  'sedan-classic': { shape: 'sedan', height: 1.6, wheel: 0.33, lamps: 'round' },
  'suv-compact': { shape: 'suv', height: 1.6, wheel: 0.33, cladding: true, roof: [0.02, 0.02, 0.022] },
  'suv-mid': { shape: 'suv', height: 1.64, wheel: 0.35, cladding: true, rails: true, lamps: 'strip' },
  'suv-ladder': { shape: 'offroad', height: 1.83, wheel: 0.38, rails: true, spare: true },
  'suv-full': { shape: 'suv', height: 1.84, wheel: 0.39, rails: true },
  'suv-offroad': { shape: 'offroad', height: 1.85, wheel: 0.4, cladding: true, spare: true, lamps: 'round' },
  'van-carrier': { shape: 'carrier', height: 1.8, wheel: 0.33 },
  'van-taxi': { shape: 'carrier', height: 1.8, wheel: 0.33, hire: true, rack: true },
  'van-micro': { shape: 'micro', height: 1.8, wheel: 0.27 },
  'van-delivery': { shape: 'micro', height: 1.88, wheel: 0.31, panel: true, hire: true },
};

/** A silhouette at the model's real length, width and height. */
function sized(shape: CarSpec, m: TrafficModel, look: CarLook): CarSpec {
  const L = shape.body[0]![0] - shape.body[shape.body.length - 1]![0];
  const mid = (shape.body[0]![0] + shape.body[shape.body.length - 1]![0]) / 2;
  const kz = (m.length - 0.03) / L;
  const kx = m.width / 1.8;
  const ky = look.height / (Math.max(...shape.cabin.map((c) => c[4])) + 0.032);
  const z = (v: number) => (v - mid) * kz;
  return {
    body: shape.body.map(([a, w, y0, y1]) => [z(a), w * kx, y0, y1 * ky]),
    cabin: shape.cabin.map(([a, wb, wr, yb, yr]) => [z(a), wb * kx, wr * kx, yb * ky, yr * ky]),
    axles: [z(shape.axles[0]), z(shape.axles[1])],
    wheel: look.wheel ?? shape.wheel,
    pillars: shape.pillars.map(z),
  };
}

function car(b: Builder, m: TrafficModel, look: CarLook) {
  const scene = b.scene;
  const c = sized(SHAPES[look.shape], m, look);
  const W = m.width / 2;
  const plate = look.hire ? PLATE_YELLOW : PLATE_WHITE;
  b.add(loft(scene, c.body.map(([z, w, y0, y1]) => ({ z, pts: shell(w, y0, y1) }))), WHITE, Surface.own);
  // Cabin: glass all round, then the painted roof skin and pillars just proud of it.
  const section = ([, wb, wr, yb, yr]: CarSpec['cabin'][number], grow = 0): [number, number][] => mirror([[wb + grow, yb - 0.04], [wr + grow, yr - 0.05], [wr - 0.09, yr + grow], [wr * 0.4, yr + 0.02 + grow]]);
  b.add(loft(scene, c.cabin.map((s) => ({ z: s[0], pts: section(s) })), { crease: true }), GLASS, Surface.glass, [c.cabin[1]![3] + 0.17, c.cabin[1]![0] - 0.52, W * 0.42]);
  const roof = c.cabin.slice(1, -1);
  b.add(loft(scene, roof.map((s) => ({ z: s[0], pts: section(s, 0.012).slice(1, -1) })), { crease: true, caps: false }), look.roof ?? WHITE, look.roof ? Surface.paint : Surface.own);
  const at = (z: number) => {
    const i = Math.max(0, c.cabin.findIndex((s, k) => k + 1 < c.cabin.length && z <= s[0] && z >= c.cabin[k + 1]![0]));
    const p = c.cabin[i]!;
    const q = c.cabin[i + 1]!;
    const t = (p[0] - z) / (p[0] - q[0]);
    return p.map((v, k) => v + (q[k]! - v) * t) as CarSpec['cabin'][number];
  };
  for (const side of [1, -1]) {
    const pillar = (z0: number, z1: number, w: number) => {
      const lo = at(z0);
      const hi = at(z1);
      const x0 = side * (lo[1] + 0.012);
      const x1 = side * (hi[2] + 0.012);
      const m = MeshBuilder.CreateRibbon('pillar', { pathArray: [
        [vec(x0, lo[3] - 0.03, z0 + w / 2), vec(x1, hi[4] - 0.05, z1 + w / 2)],
        [vec(x0, lo[3] - 0.03, z0 - w / 2), vec(x1, hi[4] - 0.05, z1 - w / 2)],
      ], sideOrientation: Mesh.DOUBLESIDE }, scene);
      b.add(m, WHITE, Surface.own);
    };
    pillar(c.cabin[0]![0] - 0.05, c.cabin[1]![0], 0.09);
    for (const z of c.pillars) pillar(z, z, 0.08);
    pillar(c.cabin[c.cabin.length - 1]![0] + 0.08, c.cabin[c.cabin.length - 2]![0], 0.14);
    // door line, handles, mirror
    const belt = at(0)[3];
    for (const z of [c.pillars[0]!, c.axles[0] - 0.55]) b.box(0.006, belt * 0.62, 0.012, side * W, belt * 0.6, z, TRIM, Surface.matte);
    b.box(0.02, 0.025, 0.16, side * (W - 0.005), belt - 0.13, c.pillars[0]! + 0.2, STEEL, Surface.metal);
    b.box(0.17, 0.12, 0.09, side * (W + 0.05), belt + 0.07, c.cabin[0]![0] - 0.42, WHITE, Surface.own);
    for (const z of c.axles) b.wheel(c.wheel, 0.2, side * (W + 0.015), z, { arch: true, steer: z > 0 });
    // lamps wrap the corners
    const nose = c.body[1]!;
    const tail = c.body[c.body.length - 2]!;
    const lampY = nose[3] - 0.09;
    if (look.lamps === 'round') b.ball(0.095, side * (nose[1] - 0.16), lampY - 0.02, nose[0], LAMP, Surface.headlamp);
    else b.box(0.34, look.lamps === 'strip' ? 0.07 : 0.12, 0.14, side * (nose[1] - 0.19), lampY, nose[0] - 0.05, LAMP, Surface.headlamp).rotation.y = side * 0.35;
    b.box(0.26, look.shape === 'sedan' ? 0.13 : 0.26, 0.12, side * (tail[1] - 0.11), tail[3] - 0.17, tail[0] + 0.01, TAIL, Surface.tail).rotation.y = -side * 0.3;
    b.box(0.12, 0.06, 0.1, side * (nose[1] - 0.05), lampY - 0.11, nose[0] - 0.07, AMBER, Surface.indicator);
    b.box(0.2, 0.06, 0.1, side * (tail[1] - 0.12), tail[3] - (look.shape === 'sedan' ? 0.27 : 0.34), tail[0] + 0.0, AMBER, Surface.indicator);
    if (look.cladding) {
      b.box(0.03, 0.13, c.axles[0] - c.axles[1] - c.wheel * 2, side * (W - 0.004), c.body[3]![2] + 0.1, (c.axles[0] + c.axles[1]) / 2, TRIM, Surface.matte);
      for (const z of c.axles) b.disc(c.wheel * 1.28, 0.03, side * (W - 0.012), c.wheel * 1.28 + 0.01, z, TRIM, Surface.matte);
    }
    if (look.rails) {
      const [z0, z1] = [c.cabin[2]![0], c.cabin[c.cabin.length - 2]![0]];
      b.box(0.035, 0.05, z0 - z1, side * (c.cabin[2]![2] - 0.1), c.cabin[2]![4] + 0.035, (z0 + z1) / 2, STEEL, Surface.metal);
    }
    if (look.panel) b.box(0.02, c.cabin[2]![4] - belt - 0.12, c.pillars[0]! - c.cabin[c.cabin.length - 2]![0] - 0.1, side * (W * 0.905), (belt + c.cabin[2]![4]) / 2 - 0.03, (c.pillars[0]! + c.cabin[c.cabin.length - 2]![0]) / 2, WHITE, Surface.own).rotation.z = side * 0.11;
  }
  const front = c.body[0]!;
  const rear = c.body[c.body.length - 1]!;
  b.box(front[1] * 1.3, 0.1, 0.05, 0, front[3] - 0.02, front[0] - 0.005, TRIM, Surface.matte); // grille
  b.box(front[1] * 1.7, 0.12, 0.05, 0, front[2] + 0.02, front[0] - 0.04, TRIM, Surface.matte); // lower intake
  b.box(rear[1] * 1.9, 0.13, 0.05, 0, rear[2] - 0.02, rear[0] + 0.04, TRIM, Surface.matte); // rear bumper insert
  b.box(0.5, 0.11, 0.02, 0, front[2] + 0.13, front[0] + 0.005, plate, Surface.matte);
  b.box(0.5, 0.11, 0.02, 0, rear[2] + 0.16, rear[0] - 0.005, plate, Surface.matte);
  const top = c.cabin[2]![4];
  const tailZ = c.cabin[c.cabin.length - 2]![0];
  if (look.spoiler) b.box(W * 1.3, 0.035, 0.26, 0, c.cabin[c.cabin.length - 2]![4] + 0.02, tailZ - 0.08, WHITE, Surface.own);
  if (look.spare) b.disc(c.wheel * 0.95, 0.16, 0, c.body[2]![3] - 0.05, rear[0] + 0.07, RUBBER, Surface.matte).rotation.set(Math.PI / 2, 0, 0);
  if (look.rack) {
    const len = c.cabin[2]![0] - tailZ;
    const z = (c.cabin[2]![0] + tailZ) / 2;
    for (const s of [1, -1]) b.box(0.03, 0.1, len, s * W * 0.68, top + 0.1, z, STEEL, Surface.metal);
    for (let i = 0; i < 4; i++) b.box(W * 1.36, 0.02, 0.05, 0, top + 0.06, z - len / 2 + (len * (i + 0.5)) / 4, STEEL, Surface.metal);
    b.box(0.62, 0.22, 0.42, 0.18, top + 0.18, z + 0.2, [0.16, 0.03, 0.03], Surface.matte);
    b.box(0.5, 0.18, 0.6, -0.25, top + 0.16, z - 0.35, [0.05, 0.08, 0.14], Surface.matte);
  }
}

/** Emergency van: white, with a red band and a cross on the sides, and a red and blue light bar. */
function ambulance(b: Builder, m: TrafficModel) {
  const H = 2.35;
  car(b, m, { shape: 'micro', height: H, wheel: 0.35, panel: true, lamps: 'wrap' });
  const W = m.width / 2;
  const RED: Rgb = [0.62, 0.02, 0.02];
  for (const s of [1, -1]) {
    b.box(0.02, 0.2, m.length * 0.8, s * (W + 0.004), 0.82, -0.1, RED, Surface.paint);
    b.box(0.03, 0.42, 0.13, s * (W * 0.93), 1.62, -0.7, RED, Surface.paint).rotation.z = s * 0.11;
    b.box(0.03, 0.13, 0.42, s * (W * 0.93), 1.62, -0.7, RED, Surface.paint).rotation.z = s * 0.11;
    b.box(0.16, 0.1, 0.1, s * (W * 0.62), H + 0.03, -m.length * 0.4, s > 0 ? [0.5, 0.01, 0.01] : [0.01, 0.03, 0.5], Surface.beacon);
    b.box(0.52, 0.15, 0.2, s * 0.3, H + 0.12, m.length * 0.2, s > 0 ? [0.5, 0.01, 0.01] : [0.01, 0.03, 0.5], Surface.beacon);
  }
  b.box(W * 1.7, 0.2, 0.04, 0, 0.82, -m.length / 2 + 0.015, RED, Surface.paint);
  b.box(1.2, 0.07, 0.26, 0, H + 0.02, m.length * 0.2, TRIM, Surface.matte);
}

/* ---------------- trucks ---------------- */

const CAB_ORANGE: Rgb = [0.78, 0.27, 0.02];

/** Forward-control cab with a raked screen, from the front face back `len` metres. */
function cab(b: Builder, f: number, w: number, top: number, len: number, floor: number, color: Rgb, kind: SurfaceKind) {
  const y = (v: number) => floor + ((v - 0.58) * (top - floor)) / 2.02;
  const k = len / 1.95;
  b.add(loft(b.scene, [
    { z: f - 0.02, pts: slab(w - 0.12, y(0.62), y(1.42), 0.06) },
    { z: f - 0.12 * k, pts: slab(w - 0.04, y(0.58), y(1.6), 0.06) },
    { z: f - 0.42 * k, pts: slab(w - 0.05, y(0.58), y(2.42), 0.1) },
    { z: f - 0.75 * k, pts: slab(w - 0.05, y(0.58), y(2.6), 0.12) },
    { z: f - len, pts: slab(w - 0.05, y(0.58), y(2.58), 0.12) },
  ], { crease: true }), color, kind);
  const rise = y(2.37) - y(1.59);
  const head: [number, number, number] = [y(2.02), f - len * 0.55, w * 0.45];
  const screen = b.add(MeshBuilder.CreateBox('g', { width: w * 2 - 0.4, height: rise, depth: 0.03 }, b.scene), GLASS, Surface.glass, head);
  screen.position.set(0, y(1.98), f - 0.235 * k);
  screen.rotation.x = -Math.atan2(0.3 * k, rise);
  b.box(w * 2 - 0.5, y(1.33) - y(0.91), 0.04, 0, y(1.12), f - 0.02, TRIM, Surface.matte); // grille
  b.box(w * 2 - 0.06, 0.2, 0.2, 0, floor + 0.02, f - 0.1, STEEL, Surface.metal); // bumper
  b.box(0.5, 0.12, 0.02, 0, floor + 0.04, f - 0.005, PLATE_YELLOW, Surface.matte);
  for (const s of [1, -1]) {
    b.box(0.2, 0.15, 0.05, s * (w - 0.26), y(1.0), f - 0.02, LAMP, Surface.headlamp);
    b.box(0.09, 0.09, 0.06, s * (w - 0.1), y(1.0), f - 0.05, AMBER, Surface.indicator);
    b.box(0.03, y(2.28) - y(1.62), len * 0.37, s * (w - 0.045), y(1.95), f - len * 0.5, GLASS, Surface.glass);
    b.box(0.09, 0.32, 0.14, s * (w - 0.0), y(1.95), f - 0.32 * k, TRIM, Surface.matte);
  }
}
/** Chassis rails, rear lamps, bumper, plate, mud flaps and wheels. */
function chassis(b: Builder, m: TrafficModel, r: number, front: number, rear: number[]) {
  const f = m.length / 2;
  const w = m.width / 2;
  b.box(m.width * 0.38, 0.22, m.length - 1, 0, r + 0.3, -0.35, TRIM, Surface.matte);
  b.box(m.width - 0.1, 0.12, 0.1, 0, r + 0.12, -f + 0.08, STEEL, Surface.metal);
  b.box(0.5, 0.12, 0.02, 0, r + 0.28, -f + 0.02, PLATE_YELLOW, Surface.matte);
  for (const s of [1, -1]) {
    b.box(0.22, 0.12, 0.05, s * (w - 0.3), r + 0.28, -f + 0.05, TAIL, Surface.tail);
    b.box(0.1, 0.12, 0.05, s * (w - 0.12), r + 0.28, -f + 0.05, AMBER, Surface.indicator);
    b.box(0.4 * w, r * 0.85, 0.02, s * (w - 0.28), r * 0.86, Math.min(...rear) - r - 0.12, TRIM, Surface.matte);
    b.wheel(r, r * 0.56, s * (w - 0.03), front, { steer: true });
    for (const z of rear) b.wheel(r, r, s * (w - 0.03), z);
  }
}

function slattedLorry(b: Builder, m: TrafficModel) {
  const f = m.length / 2;
  const w = m.width / 2;
  const wood: Rgb = [0.36, 0.12, 0.035];
  const tarp: Rgb = [0.1, 0.13, 0.12];
  cab(b, f, w, 2.6, 1.95, 0.58, CAB_ORANGE, Surface.paint);
  chassis(b, m, 0.49, f - 1.25, [-f + 1.55, -f + 2.65]);
  b.extrude(w - 0.03, 1.02, 1.16, -f + 0.05, f - 2.1, 0.02, TRIM, Surface.matte);
  b.extrude(w - 0.08, 1.12, 2.42, -f + 0.1, f - 2.12, 0.03, wood, Surface.matte);
  const cargo = m.length - 2.2;
  const ribs = 11;
  for (let i = 0; i <= ribs; i++) {
    const z = -f + 0.14 + (i * (cargo - 0.1)) / ribs;
    for (const s of [1, -1]) b.box(0.07, 1.34, 0.08, s * (w - 0.055), 1.77, z, CAB_ORANGE);
  }
  for (const y of [1.34, 1.74, 2.14, 2.42]) for (const s of [1, -1]) b.box(0.05, 0.06, cargo, s * (w - 0.06), y, -f + 0.1 + cargo / 2, CAB_ORANGE);
  // Laced tarpaulin, sagging between its hoops.
  const sag: { z: number; pts: [number, number][] }[] = [];
  for (let i = 0; i <= 12; i++) {
    const y = 2.72 + (i % 3 === 0 ? 0.07 : -0.03) + 0.05 * Math.sin(i * 1.7);
    sag.push({ z: f - 2.1 - (i * (cargo + 0.02)) / 12, pts: mirror([[w - 0.02, 2.3], [w - 0.03, 2.48], [w - 0.3, y - 0.05], [0.35, y + 0.06]]) });
  }
  b.add(loft(b.scene, sag), tarp, Surface.matte);
  for (let i = 0; i < 4; i++) b.box(m.width - 0.24, 0.26, 0.05, 0, 1.32 + i * 0.31, -f + 0.09, i % 2 ? CAB_ORANGE : wood, Surface.matte);
  for (const s of [1, -1]) b.box(0.34, 0.42, 1.1, s * (w - 0.28), 0.74, 0.6, STEEL, Surface.metal);
}

function containerTruck(b: Builder, m: TrafficModel) {
  const f = m.length / 2;
  const w = m.width / 2;
  cab(b, f, w - 0.04, 2.75, 1.9, 0.6, [0.72, 0.72, 0.7], Surface.paint);
  chassis(b, m, 0.5, f - 1.2, [-f + 1.3, -f + 2.45]);
  const len = m.length - 2.15;
  const z = -f + 0.06 + len / 2;
  b.box(m.width - 0.04, 2.5, len, 0, 2.38, z, WHITE, Surface.own);
  for (let i = 0; i < 22; i++) for (const s of [1, -1]) b.box(0.03, 2.3, len / 44, s * (w - 0.012), 2.38, -f + 0.2 + (i * (len - 0.2)) / 21.5, WHITE, Surface.own);
  for (const x of [-0.75, -0.3, 0.3, 0.75]) b.box(0.035, 2.3, 0.04, x, 2.38, -f + 0.05, STEEL, Surface.metal); // door bars
  for (const s of [1, -1]) b.box(0.3, 0.4, 0.9, s * (w - 0.3), 0.76, 0.7, STEEL, Surface.metal);
}

function tipper(b: Builder, m: TrafficModel) {
  const f = m.length / 2;
  const w = m.width / 2;
  const body: Rgb = [0.6, 0.36, 0.03];
  cab(b, f, w, 2.65, 1.8, 0.62, body, Surface.paint);
  chassis(b, m, 0.5, f - 1.15, [-f + 1.1, -f + 2.2]);
  const z1 = f - 2;
  b.add(loft(b.scene, [
    { z: z1, pts: [[w - 0.3, 1.1], [w - 0.06, 1.35], [w - 0.03, 2.2], [-w + 0.03, 2.2], [-w + 0.06, 1.35], [-w + 0.3, 1.1]] },
    { z: -f + 0.12, pts: [[w - 0.3, 1.1], [w - 0.06, 1.35], [w - 0.03, 2.2], [-w + 0.03, 2.2], [-w + 0.06, 1.35], [-w + 0.3, 1.1]] },
  ], { crease: true }), body);
  for (let i = 0; i < 6; i++) for (const s of [1, -1]) b.box(0.05, 0.85, 0.09, s * (w - 0.03), 1.77, -f + 0.3 + (i * (z1 + f - 0.6)) / 5, body);
  b.box(m.width - 0.1, 0.08, 0.9, 0, 2.72, z1 + 0.45, body); // cab guard
  // Heaped sand.
  const heap = (h: number): [number, number][] => mirror([[w - 0.14, 2.16], [w * 0.6, 2.16 + h * 0.65], [0.2, 2.16 + h]]);
  b.add(loft(b.scene, [{ z: z1 - 0.15, pts: heap(0.05) }, { z: z1 - 1.1, pts: heap(0.46) }, { z: -f + 1.5, pts: heap(0.38) }, { z: -f + 0.3, pts: heap(0.04) }]), [0.36, 0.25, 0.13], Surface.matte);
}

function waterTanker(b: Builder, m: TrafficModel) {
  const f = m.length / 2;
  const w = m.width / 2;
  const blue: Rgb = [0.04, 0.16, 0.36];
  cab(b, f, w - 0.05, 2.5, 1.75, 0.58, [0.7, 0.68, 0.6], Surface.paint);
  chassis(b, m, 0.47, f - 1.1, [-f + 1.5]);
  const oval = (k: number): [number, number][] => Array.from({ length: 13 }, (_, i) => [Math.cos(-0.5 + (i * (Math.PI + 1)) / 12) * (w - 0.06) * k, 1.72 + Math.sin(-0.5 + (i * (Math.PI + 1)) / 12) * 0.74 * k]);
  b.add(loft(b.scene, [{ z: f - 1.95, pts: oval(0.86) }, { z: f - 2.1, pts: oval(1) }, { z: -f + 0.35, pts: oval(1) }, { z: -f + 0.2, pts: oval(0.86) }]), blue);
  b.box(m.width - 0.16, 0.14, m.length - 2.2, 0, 1.12, -0.9, TRIM, Surface.matte);
  for (const z of [f - 2.6, -0.8, -f + 0.9]) b.box(0.62, 0.12, 0.5, 0, 2.5, z, STEEL, Surface.metal);
  for (const s of [1, -1]) b.box(0.03, 0.16, m.length - 2.9, s * (w - 0.045), 1.72, -0.9, [0.75, 0.75, 0.72]);
  for (let i = 0; i < 5; i++) b.box(0.4, 0.03, 0.03, 0.4, 1.2 + i * 0.27, -f + 0.16, STEEL, Surface.metal); // ladder
  for (const x of [0.2, 0.6]) b.box(0.03, 1.4, 0.03, x, 1.75, -f + 0.16, STEEL, Surface.metal);
  b.disc(0.13, 0.5, -0.35, 0.98, -f + 0.2, TRIM, Surface.matte, 10); // coiled hose
}

function boxTruck(b: Builder, m: TrafficModel) {
  const f = m.length / 2;
  const w = m.width / 2;
  cab(b, f, w - 0.05, 2.15, 1.45, 0.46, WHITE, Surface.own);
  chassis(b, m, 0.38, f - 0.95, [-f + 1.15]);
  const len = m.length - 1.6;
  b.box(m.width - 0.02, 1.95, len, 0, 1.86, -f + 0.06 + len / 2, [0.78, 0.78, 0.75]);
  for (const s of [1, -1]) b.box(0.02, 0.32, len, s * (w - 0.002), 1.35, -f + 0.06 + len / 2, WHITE, Surface.own);
  b.box(0.03, 1.8, 0.03, 0, 1.86, -f + 0.05, STEEL, Surface.metal);
  for (const y of [1.02, 2.8]) b.box(m.width - 0.04, 0.06, 0.05, 0, y, -f + 0.06, STEEL, Surface.metal);
}

function miniTruck(b: Builder, m: TrafficModel) {
  const f = m.length / 2;
  const w = m.width / 2;
  cab(b, f, w - 0.02, 1.84, 1.25, 0.4, WHITE, Surface.own);
  chassis(b, m, 0.27, f - 0.6, [-f + 0.75]);
  const len = m.length - 1.35;
  const z = -f + 0.05 + len / 2;
  b.box(m.width - 0.04, 0.06, len, 0, 0.78, z, TRIM, Surface.matte);
  for (const s of [1, -1]) b.box(0.03, 0.36, len, s * (w - 0.03), 0.98, z, WHITE, Surface.own);
  b.box(m.width - 0.06, 0.36, 0.03, 0, 0.98, -f + 0.05, WHITE, Surface.own);
  // Load: water cans, crates and sacks.
  for (let i = 0; i < 3; i++) for (const s of [1, -1]) b.box(0.42, 0.44, 0.4, s * 0.26, 1.04, z + 0.6 - i * 0.48, i % 2 ? [0.12, 0.3, 0.5] : [0.34, 0.26, 0.15], Surface.matte);
  b.box(0.8, 0.26, 0.9, 0, 1.38, z + 0.1, [0.42, 0.36, 0.26], Surface.matte);
}

/* ---------------- buses ---------------- */

interface BusLook {
  lower: Rgb;
  upper: Rgb;
  stripe: Rgb;
  top: number;
  floor: number;
  /** open windows with bars (city) or one dark band (air-conditioned) */
  sealed?: boolean;
  own?: boolean;
  roofUnit?: boolean;
  luggage?: boolean;
  doors: number;
  wheel?: number;
}
const BUSES: Record<string, BusLook> = {
  'bus-city': { lower: [0.5, 0.035, 0.025], upper: [0.72, 0.68, 0.58], stripe: PLATE_YELLOW, top: 3.02, floor: 0.42, doors: 2 },
  'bus-city-lowfloor': { lower: [0.05, 0.2, 0.42], upper: [0.7, 0.72, 0.74], stripe: [0.8, 0.8, 0.8], top: 3.05, floor: 0.3, sealed: true, roofUnit: true, doors: 2 },
  'bus-city-deluxe': { lower: [0.03, 0.27, 0.12], upper: [0.7, 0.72, 0.62], stripe: [0.8, 0.8, 0.76], top: 3.02, floor: 0.42, doors: 2 },
  'bus-city-small': { lower: [0.5, 0.22, 0.02], upper: [0.74, 0.72, 0.66], stripe: [0.4, 0.03, 0.03], top: 2.75, floor: 0.4, doors: 1, wheel: 0.42 },
  'bus-private-coach': { lower: WHITE, upper: WHITE, stripe: [0.02, 0.02, 0.025], top: 3.4, floor: 0.36, sealed: true, own: true, roofUnit: true, luggage: true, doors: 1 },
  'bus-private-staff': { lower: [0.74, 0.74, 0.72], upper: [0.74, 0.74, 0.72], stripe: [0.05, 0.12, 0.34], top: 2.95, floor: 0.4, doors: 1 },
  'bus-private-mini': { lower: WHITE, upper: WHITE, stripe: [0.1, 0.1, 0.11], top: 2.6, floor: 0.38, sealed: true, own: true, doors: 1, wheel: 0.38 },
};

function bus(b: Builder, m: TrafficModel, c: BusLook) {
  const L = m.length;
  const f = L / 2;
  const w = m.width / 2;
  const kind = c.own ? Surface.own : Surface.paint;
  const waist = c.floor + (c.top - c.floor) * 0.36;
  const sill = waist + 0.16;
  const glassH = c.top - sill - 0.58;
  const gy = sill + glassH / 2;
  const body = (y0: number, y1: number, r: number, col: Rgb) =>
    b.add(loft(b.scene, [
      { z: f - 0.02, pts: slab(w - 0.14, y0, y1, r) },
      { z: f - 0.1, pts: slab(w - 0.03, y0, y1, r) },
      { z: f - 0.35, pts: slab(w, y0, y1, r) },
      { z: -f + 0.15, pts: slab(w, y0, y1, r) },
      { z: -f + 0.03, pts: slab(w - 0.06, y0, y1, r) },
    ], { crease: true }), col, kind);
  body(c.floor, waist + 0.01, 0.05, c.lower);
  body(waist, c.top, 0.2, c.upper);
  const r = c.wheel ?? 0.5;
  const rear = -f + L * 0.27;
  const bays = Math.round((L - 2.4) / 0.96);
  const z0 = -f + 0.55;
  const span = L - 2.4;
  const rows: [number, number, number] = [sill + glassH * 0.42, span / bays, 0];
  const pane = (pw: number, ph: number, d: number, x: number, y: number, z: number, info?: Part['info']) => {
    b.box(pw, ph, d, x, y, z, GLASS, Surface.glass);
    b.parts[b.parts.length - 1]!.info = info;
  };
  for (const s of [1, -1]) {
    if (c.sealed) pane(0.02, glassH + 0.12, span + 0.2, s * (w + 0.002), gy, z0 + span / 2, rows);
    for (let i = 0; i < bays; i++) {
      const z = z0 + ((i + 0.5) * span) / bays;
      if (c.sealed) {
        b.box(0.026, glassH + 0.12, 0.03, s * (w + 0.002), gy, z - span / bays / 2, TRIM, Surface.matte);
        continue;
      }
      pane(0.02, glassH, span / bays - 0.13, s * (w + 0.002), gy, z, rows);
      b.box(0.028, glassH, 0.03, s * (w + 0.005), gy, z, STEEL, Surface.metal);
      for (const y of [gy - 0.23, gy - 0.05]) b.box(0.03, 0.018, span / bays - 0.13, s * (w + 0.008), y, z, STEEL, Surface.metal);
    }
    b.box(0.03, 0.07, L - 0.7, s * (w + 0.003), waist + 0.05, -0.05, c.stripe);
    b.box(0.03, 0.05, L - 0.7, s * (w + 0.003), c.floor + 0.44, -0.05, c.own ? c.stripe : c.upper);
    if (c.luggage) for (let i = 0; i < 3; i++) b.box(0.012, 0.5, 1.3, s * (w + 0.003), c.floor + 0.36, 1.7 - i * 1.4, TRIM, Surface.matte);
    b.box(0.32, 0.15, 0.04, s * (w - 0.36), c.floor + 0.36, f - 0.01, LAMP, Surface.headlamp);
    b.box(0.12, 0.1, 0.05, s * (w - 0.14), c.floor + 0.36, f - 0.03, AMBER, Surface.indicator);
    b.box(0.16, 0.3, 0.04, s * (w - 0.18), waist - 0.34, -f + 0.02, TAIL, Surface.tail);
    b.box(0.16, 0.1, 0.04, s * (w - 0.18), waist - 0.56, -f + 0.02, AMBER, Surface.indicator);
    b.box(0.08, 0.34, 0.18, s * (w + 0.07), gy + 0.12, f - 0.14, TRIM, Surface.matte);
    b.wheel(r, 0.28, s * (w + 0.005), f - Math.min(2.35, L * 0.22), { arch: true, steer: true });
    b.wheel(r, 0.4, s * (w + 0.005), rear, { arch: true });
  }
  // Doors on the left (kerb) side.
  const doorH = gy + glassH / 2 - c.floor - 0.12;
  for (const z of [f - 1.05, -f + 1.55].slice(0, c.doors)) b.box(0.04, doorH, 0.9, -(w + 0.004), c.floor + 0.1 + doorH / 2, z, TRIM, Surface.glass);
  const wind = glassH + 0.24;
  pane(m.width - 0.4, wind, 0.04, 0, gy - 0.04, f - 0.02, [gy + 0.02, f - 0.75, w * 0.52]);
  b.box(0.04, wind, 0.05, 0, gy - 0.04, f - 0.015, c.upper, kind);
  b.box(m.width - 0.7, 0.28, 0.04, 0, c.top - 0.26, f - 0.015, [0.03, 0.03, 0.03], Surface.matte); // route board
  if (!c.own) b.box(m.width - 1.05, 0.12, 0.05, 0, c.top - 0.26, f - 0.01, [0.85, 0.42, 0.04], Surface.headlamp);
  b.box(m.width - 0.1, 0.22, 0.12, 0, c.floor + 0.08, f - 0.06, TRIM, Surface.matte);
  b.box(m.width - 0.6, glassH * 0.85, 0.04, 0, gy + 0.05, -f + 0.02, GLASS, Surface.glass);
  b.box(m.width - 0.1, 0.22, 0.1, 0, c.floor + 0.08, -f + 0.05, TRIM, Surface.matte);
  b.box(0.9, 0.4, 0.03, 0, waist - 0.36, -f + 0.02, TRIM, Surface.matte); // engine grille
  b.box(0.52, 0.12, 0.03, 0, c.floor + 0.26, -f + 0.015, PLATE_YELLOW, Surface.matte);
  if (c.roofUnit) b.box(m.width * 0.7, 0.2, 2.6, 0, c.top + 0.06, 0.4, c.upper, kind);
  else b.box(m.width * 0.6, 0.12, L * 0.2, 0, c.top + 0.02, 0.6, c.upper, kind);
}

/* ---------------- auto-rickshaws ---------------- */

const SKIN: Rgb = [0.2, 0.095, 0.05];
const HAIR: Rgb = [0.01, 0.009, 0.008];

function auto(b: Builder, m: TrafficModel) {
  const goods = m.key === 'auto-goods';
  const share = m.key === 'auto-share';
  const yellow: Rgb = goods ? WHITE : [0.83, 0.42, 0.012];
  const kind = goods ? Surface.own : Surface.paint;
  const lower: Rgb = m.key === 'auto-cng' ? [0.03, 0.24, 0.07] : yellow;
  const hood: Rgb = [0.02, 0.021, 0.022];
  const khaki: Rgb = [0.28, 0.2, 0.1];
  const f = m.length / 2;
  const w = m.width / 2;
  // Narrow curved nose, low floor, wide rear body.
  b.add(loft(b.scene, [
    { z: f - 0.01, pts: shell(0.16, 0.46, 0.78) },
    { z: f - 0.08, pts: shell(0.3, 0.36, 0.95) },
    { z: f - 0.28, pts: shell(0.45, 0.3, 1.04) },
    { z: f - 0.5, pts: shell(w - 0.09, 0.27, 1.06) },
    { z: f - 0.56, pts: shell(w - 0.07, 0.26, 0.46) },
  ]), yellow, kind);
  b.extrude(w - 0.05, 0.26, 0.42, -0.5, f - 0.55, 0.04, lower, kind);
  const hoop = (hw: number, y: number): [number, number][] => mirror([[hw, y - 0.26], [hw - 0.03, y - 0.1], [hw - 0.16, y], [hw * 0.4, y + 0.05]]);
  if (goods) {
    b.box(m.width - 0.02, 0.06, f + 0.35, 0, 0.62, -f + (f + 0.35) / 2 + 0.02, TRIM, Surface.matte);
    for (const s of [1, -1]) b.box(0.03, 0.34, f + 0.35, s * (w - 0.03), 0.8, -f + (f + 0.35) / 2 + 0.02, WHITE, Surface.own);
    b.box(m.width - 0.06, 0.34, 0.03, 0, 0.8, -f + 0.03, WHITE, Surface.own);
    for (let i = 0; i < 4; i++) b.box(0.54, 0.36, 0.5, i % 2 ? 0.29 : -0.29, 0.88, -0.35 - Math.floor(i / 2) * 0.56, i % 3 ? [0.38, 0.3, 0.2] : [0.1, 0.22, 0.12], Surface.matte);
    b.add(loft(b.scene, [{ z: f - 0.46, pts: hoop(w - 0.09, 1.68) }, { z: 0.2, pts: hoop(w - 0.05, 1.72) }]), hood, Surface.matte);
    b.box(m.width - 0.2, 0.75, 0.04, 0, 1.2, 0.2, WHITE, Surface.own);
  } else {
    b.add(loft(b.scene, [
      { z: -0.42, pts: shell(w - 0.02, 0.26, 0.86) },
      { z: -f + 0.44, pts: shell(w, 0.28, 0.98) },
      { z: -f + 0.12, pts: shell(w - 0.04, 0.34, 0.98) },
      { z: -f + 0.01, pts: shell(w - 0.13, 0.44, 0.86) },
    ]), lower, kind);
    b.add(loft(b.scene, [{ z: f - 0.46, pts: hoop(w - 0.09, 1.68) }, { z: 0.4, pts: hoop(w - 0.04, 1.74) }, { z: -0.2, pts: hoop(w - 0.03, 1.7) }, { z: -0.75, pts: hoop(w - 0.02, 1.74) }, { z: -f + 0.14, pts: hoop(w - 0.04, 1.62) }]), m.key === 'auto-cng' ? [0.6, 0.34, 0.03] : hood, Surface.matte);
    b.box(m.width - 0.11, 0.72, 0.05, 0, 1.28, -f + 0.1, hood, Surface.matte).rotation.x = 0.06;
    b.box(0.52, 0.2, 0.02, 0, 1.4, -f + 0.065, GLASS, Surface.glass);
    b.box(m.width - 0.19, 0.16, 0.42, 0, 0.72, -0.62, [0.12, 0.02, 0.018], Surface.matte);
    b.box(m.width - 0.19, 0.5, 0.1, 0, 1.0, -0.86, [0.12, 0.02, 0.018], Surface.matte);
    for (const x of share ? [-0.36, 0, 0.36] : [-0.28]) {
      b.limb([x, 0.8, -0.7], [x, 1.2, -0.66], 0.15, WHITE, Surface.cloth);
      b.ball(0.11, x, 1.42, -0.62, SKIN, Surface.matte);
      b.ball(0.115, x, 1.45, -0.645, HAIR, Surface.matte);
    }
  }
  b.box(m.width - 0.29, 0.58, 0.025, 0, 1.36, f - 0.44, [0.04, 0.05, 0.055], Surface.glass).rotation.x = -0.14;
  b.limb([0, 0.72, 0.16], [0, 1.16, 0.22], 0.17, khaki);
  for (const s of [1, -1]) b.limb([s * 0.18, 1.12, 0.22], [s * 0.28, 0.98, 0.58], 0.045, khaki);
  b.limb([-0.3, 1.0, 0.6], [0.3, 1.0, 0.6], 0.018, TRIM);
  b.ball(0.115, 0, 1.4, 0.25, SKIN, Surface.matte);
  b.ball(0.118, 0, 1.43, 0.225, HAIR, Surface.matte);
  for (const s of [1, -1]) {
    b.limb([s * (w - 0.1), 1.0, f - 0.48], [s * (w - 0.1), 1.5, f - 0.52], 0.022, TRIM);
    if (!goods) b.limb([s * (w - 0.04), 0.86, -0.4], [s * (w - 0.04), 1.5, -0.4], 0.02, TRIM);
    b.box(0.1, 0.07, 0.05, s * (w - 0.02), 1.2, f - 0.42, TRIM, Surface.matte); // mirrors
    b.box(0.13, 0.1, 0.04, s * (w - 0.17), 0.62, -f + 0.02, TAIL, Surface.tail);
    b.box(0.09, 0.07, 0.04, s * (w - 0.17), 0.73, -f + 0.03, AMBER, Surface.indicator);
    b.box(0.08, 0.07, 0.05, s * 0.36, 0.86, f - 0.16, AMBER, Surface.indicator);
    b.wheel(0.23, 0.13, s * (w - 0.01), -f + 0.46, { arch: !goods });
  }
  const n = b.parts.length;
  b.disc(0.23, 0.12, 0, 0.23, f - 0.27, RUBBER, Surface.matte);
  b.turning(n, 0.23, f - 0.27, 0.001);
  b.box(0.2, 0.2, 0.05, 0, 0.82, f - 0.02, LAMP, Surface.headlamp);
  b.box(0.42, 0.1, 0.02, 0, 0.5, -f + 0.01, PLATE_YELLOW, Surface.matte);
}

/* ---------------- two-wheelers ---------------- */

interface BikeLook {
  scooter?: boolean;
  /** 0 upright … 1 crouched */
  lean: number;
  seat: number;
  pillion?: boolean;
  box?: Rgb;
  fairing?: boolean;
  round?: boolean;
  helmet: boolean;
  wheel: number;
}
const BIKES: Record<string, BikeLook> = {
  'bike-commuter': { lean: 0.25, seat: 0.88, helmet: true, wheel: 0.3 },
  'bike-commuter-pillion': { lean: 0.2, seat: 0.88, helmet: true, pillion: true, wheel: 0.3 },
  'bike-classic': { lean: 0.1, seat: 0.86, helmet: true, round: true, wheel: 0.33 },
  'bike-sport': { lean: 0.9, seat: 0.9, helmet: true, fairing: true, wheel: 0.3 },
  'bike-naked': { lean: 0.5, seat: 0.88, helmet: true, wheel: 0.31 },
  'bike-cruiser': { lean: 0, seat: 0.78, helmet: true, round: true, wheel: 0.33 },
  'bike-delivery': { lean: 0.2, seat: 0.88, helmet: true, box: [0.5, 0.09, 0.03], wheel: 0.3 },
  'bike-moped': { lean: 0.05, seat: 0.84, helmet: false, round: true, wheel: 0.27 },
  'scooter-family': { scooter: true, lean: 0.05, seat: 0.8, helmet: true, wheel: 0.22 },
  'scooter-family-pillion': { scooter: true, lean: 0.05, seat: 0.8, helmet: false, pillion: true, wheel: 0.22 },
  'scooter-retro': { scooter: true, lean: 0, seat: 0.8, helmet: true, round: true, wheel: 0.21 },
  'scooter-sport': { scooter: true, lean: 0.15, seat: 0.82, helmet: true, fairing: true, wheel: 0.23 },
  'scooter-electric': { scooter: true, lean: 0.05, seat: 0.8, helmet: true, box: [0.03, 0.2, 0.14], wheel: 0.22 },
};

function rider(b: Builder, o: { z: number; y: number; lean: number; hands: [number, number]; feet: [number, number]; helmet: boolean; cloth: Rgb; kind: SurfaceKind; grip: number }) {
  const jeans: Rgb = [0.035, 0.05, 0.1];
  const h = 0.44;
  const sy = o.y + 0.04 + h * Math.cos(o.lean * 0.8);
  const sz = o.z + h * Math.sin(o.lean * 0.8) + 0.05;
  b.limb([0, o.y + 0.04, o.z], [0, sy, sz], 0.155, o.cloth, o.kind);
  b.limb([-0.16, sy, sz], [0.16, sy, sz], 0.075, o.cloth, o.kind);
  for (const s of [1, -1]) {
    const kz = o.z + 0.4;
    b.limb([s * 0.1, o.y + 0.03, o.z + 0.02], [s * 0.18, o.y - 0.05, kz], 0.08, jeans);
    b.limb([s * 0.18, o.y - 0.05, kz], [s * 0.17, o.feet[0] + 0.05, o.feet[1]], 0.058, jeans);
    b.box(0.09, 0.08, 0.25, s * 0.17, o.feet[0], o.feet[1] + 0.06, TRIM, Surface.matte);
    const ey = (sy + o.hands[0]) / 2 - 0.05;
    const ez = (sz + o.hands[1]) / 2 - 0.03;
    b.limb([s * 0.2, sy - 0.01, sz], [s * 0.26, ey, ez], 0.047, o.cloth, o.kind);
    b.limb([s * 0.26, ey, ez], [s * o.grip, o.hands[0], o.hands[1]], 0.035, SKIN);
  }
  const hz = sz + 0.05 + o.lean * 0.06;
  if (o.helmet) {
    b.ball(0.142, 0, sy + 0.23, hz, WHITE, Surface.own);
    b.box(0.21, 0.09, 0.06, 0, sy + 0.23, hz + 0.115, GLASS, Surface.matte);
  } else {
    b.ball(0.11, 0, sy + 0.21, hz, SKIN, Surface.matte);
    b.ball(0.116, 0, sy + 0.24, hz - 0.025, HAIR, Surface.matte);
  }
}

function twoWheeler(b: Builder, m: TrafficModel, c: BikeLook) {
  const r = c.wheel;
  const f = m.length / 2 - r - 0.01;
  const own = Surface.own;
  for (const z of [f, -f]) {
    const n = b.parts.length;
    b.disc(r, c.scooter ? 0.1 : 0.09, 0, r, z, RUBBER, Surface.matte, 16);
    b.disc(r * 0.68, 0.1, 0, r, z, [0.05, 0.05, 0.052], Surface.matte, 10);
    for (const x of [0.054, -0.054]) b.spokes(r * 0.64, c.round ? 6 : 5, x, r, z);
    b.turning(n, r, z, z > 0 ? 0.001 : 0);
  }
  const barZ = f - 0.3;
  const barY = c.scooter ? 1.02 : c.fairing ? 0.92 : 1.04;
  const seatZ = c.scooter ? -0.28 : -0.2;
  if (c.scooter) {
    // Front apron, footboard, enclosed rear body.
    b.add(loft(b.scene, [{ z: f + 0.12, pts: shell(0.07, r + 0.18, r + 0.34) }, { z: f, pts: shell(0.12, r + 0.16, r + 0.44) }, { z: f - 0.18, pts: shell(0.19, 0.3, 0.86) }, { z: f - 0.27, pts: shell(0.2, 0.28, 0.92) }]), WHITE, own);
    b.box(0.34, 0.06, f + 0.05, 0, 0.29, 0.12, TRIM, Surface.matte);
    b.add(loft(b.scene, [{ z: 0.02, pts: shell(0.12, 0.3, 0.68) }, { z: -0.12, pts: shell(0.17, 0.3, 0.74) }, { z: -0.5, pts: shell(0.19, 0.36, 0.76) }, { z: -f - r * 0.75, pts: shell(0.1, 0.56, 0.72) }]), WHITE, own);
    b.add(loft(b.scene, [{ z: 0.06, pts: shell(0.12, 0.72, 0.8) }, { z: -0.3, pts: shell(0.16, 0.74, 0.82) }, { z: -0.72, pts: shell(0.12, 0.76, 0.86) }]), TRIM, Surface.matte);
    b.limb([0, 0.85, barZ + 0.02], [0, barY, barZ - 0.04], 0.05, TRIM);
    b.box(0.26, 0.14, 0.14, 0, barY - 0.02, barZ, WHITE, own);
  } else {
    for (const s of [1, -1]) {
      b.limb([s * 0.08, r, f], [s * 0.08, 0.98, f - 0.28], 0.024, STEEL, Surface.metal);
      b.limb([s * 0.07, r, -f], [s * 0.1, 0.66, -0.3], 0.025, TRIM);
    }
    b.box(0.26, 0.32, 0.42, 0, 0.45, 0.05, STEEL, Surface.metal);
    b.limb([0.15, 0.32, 0.15], [0.17, 0.36, -f - 0.12], 0.045, STEEL, Surface.metal);
    const k = c.seat - 0.88;
    b.add(loft(b.scene, [{ z: 0.42, pts: shell(0.1, 0.74 + k, 0.9 + k) }, { z: 0.26, pts: shell(0.16, 0.66 + k, 0.98 + k) }, { z: -0.02, pts: shell(0.15, 0.62 + k, 0.94 + k) }, { z: -0.16, pts: shell(0.1, 0.62 + k, 0.84 + k) }]), WHITE, own);
    b.add(loft(b.scene, [{ z: -0.1, pts: shell(0.12, 0.76 + k, 0.86 + k) }, { z: -0.4, pts: shell(0.15, 0.78 + k, 0.88 + k) }, { z: -0.74, pts: shell(0.11, 0.82 + k, 0.92 + k) }]), TRIM, Surface.matte);
    b.add(loft(b.scene, [{ z: -0.2, pts: shell(0.13, 0.55, 0.77 + k) }, { z: -0.6, pts: shell(0.12, 0.62, 0.82 + k) }, { z: -f - 0.12, pts: shell(0.06, 0.74, 0.84) }]), WHITE, own);
    if (c.round) for (const z of [f, -f]) b.add(loft(b.scene, [{ z: z + r * 0.8, pts: shell(0.07, r * 1.32, r * 1.45) }, { z, pts: shell(0.075, r * 1.98, r * 2.12) }, { z: z - r * 0.8, pts: shell(0.07, r * 1.32, r * 1.45) }], { caps: false }), WHITE, own);
    if (c.fairing) b.add(loft(b.scene, [{ z: f - 0.02, pts: shell(0.07, 0.72, 0.84) }, { z: f - 0.16, pts: shell(0.17, 0.56, 1.0) }, { z: f - 0.42, pts: shell(0.2, 0.36, 1.06) }, { z: 0.05, pts: shell(0.16, 0.34, 0.7) }]), WHITE, own);
  }
  b.limb([-0.32, barY, barZ - 0.06], [0.32, barY, barZ - 0.06], 0.018, TRIM);
  for (const s of [1, -1]) {
    b.box(0.1, 0.07, 0.03, s * 0.29, barY + 0.17, barZ - 0.02, TRIM, Surface.matte); // mirrors
    b.box(0.07, 0.05, 0.05, s * 0.16, c.scooter ? 0.76 : 0.84, f - 0.1, AMBER, Surface.indicator);
    b.box(0.07, 0.05, 0.05, s * 0.13, 0.72, -f - r * 0.6, AMBER, Surface.indicator);
  }
  b.ball(0.085, 0, c.scooter ? barY - 0.01 : 0.92, c.scooter ? barZ + 0.05 : f - 0.13, LAMP, Surface.headlamp);
  b.box(0.13, 0.06, 0.04, 0, 0.78, -f - r * 0.66, TAIL, Surface.tail);
  b.box(0.2, 0.13, 0.02, 0, 0.6, -f - r * 0.82, PLATE_WHITE, Surface.matte);
  if (c.box) b.box(0.42, 0.42, 0.42, 0, c.seat + 0.26, -0.68, c.box, Surface.matte);
  rider(b, { z: seatZ, y: c.seat, lean: c.lean, hands: [barY + 0.02, barZ - 0.08], feet: c.scooter ? [0.36, 0.3] : [0.34, c.fairing ? -0.12 : 0.08], helmet: c.helmet, cloth: WHITE, kind: Surface.cloth, grip: 0.27 });
  if (c.pillion) rider(b, { z: seatZ - 0.36, y: c.seat + 0.03, lean: 0.05, hands: [c.seat + 0.16, seatZ - 0.05], feet: [0.4, seatZ - 0.05], helmet: false, cloth: [0.42, 0.05, 0.16], kind: Surface.matte, grip: 0.17 });
}

/** The parts of one model, ready to be merged. */
export function modelParts(scene: Scene, m: TrafficModel): Part[] {
  const b = new Builder(scene);
  if (CARS[m.key]) car(b, m, CARS[m.key]!);
  else if (BUSES[m.key]) bus(b, m, BUSES[m.key]!);
  else if (BIKES[m.key]) twoWheeler(b, m, BIKES[m.key]!);
  else if (m.key.startsWith('auto-')) auto(b, m);
  else if (m.key === 'ambulance') ambulance(b, m);
  else if (TRUCKS[m.key]) TRUCKS[m.key]!(b, m);
  else throw new Error(`no body for traffic model ${m.key}`);
  return b.parts;
}
const TRUCKS: Record<string, (b: Builder, m: TrafficModel) => void> = {
  'truck-slatted': slattedLorry,
  'truck-container': containerTruck,
  'truck-tipper': tipper,
  'truck-water': waterTanker,
  'truck-box': boxTruck,
  'truck-mini': miniTruck,
};
