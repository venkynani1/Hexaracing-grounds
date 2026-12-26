/**
 * Original vehicle bodies for ambient traffic, modelled from the proportions of what is on OMR in the reference photos:
 * three-box sedan, hatchback, tall people-carrier, lorry with a slatted body, city bus, auto-rickshaw and motorcycle
 * with rider. Everything is lofted or extruded in metres inside the shared collision footprint (TRAFFIC_TYPES), front
 * towards +Z, wheels on y = 0. No badges, no manufacturer-specific styling.
 */
import { Mesh, MeshBuilder, Vector3, VertexData, type Scene } from '@babylonjs/core';
import { TRAFFIC_TYPES } from '@redline/shared';

export type Rgb = [number, number, number];
/** How a part responds to light (see `TrafficLook`). */
export const Surface = { paint: 0, glass: 1, matte: 2, headlamp: 3, tail: 4, metal: 5 } as const;
export type SurfaceKind = (typeof Surface)[keyof typeof Surface];
export interface Part {
  mesh: Mesh;
  color: Rgb;
  kind: SurfaceKind;
}

const vec = (x: number, y: number, z: number) => new Vector3(x, y, z);

const RUBBER: Rgb = [0.022, 0.022, 0.023];
const TRIM: Rgb = [0.03, 0.03, 0.032];
const GLASS: Rgb = [0.018, 0.024, 0.03];
const STEEL: Rgb = [0.42, 0.43, 0.45];
const LAMP: Rgb = [0.82, 0.82, 0.78];
const TAIL: Rgb = [0.42, 0.015, 0.012];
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
  add(mesh: Mesh, color: Rgb, kind: SurfaceKind = Surface.paint) {
    this.parts.push({ mesh, color, kind });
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
  /** Tyre, rim and (for bodies with flush sides) the dark wheel arch behind them. `x` = outer face of the tyre. */
  wheel(r: number, w: number, x: number, z: number, arch = false) {
    const s = Math.sign(x) || 1;
    if (arch) this.disc(r * 1.17, 0.12, x - s * 0.075, r * 1.17 + 0.01, z, [0.006, 0.006, 0.006], Surface.matte);
    this.disc(r, w, x - (s * w) / 2, r, z, RUBBER, Surface.matte);
    this.disc(r * 0.64, 0.02, x + s * 0.003, r, z, STEEL, Surface.metal, 12);
    this.disc(r * 0.2, 0.03, x + s * 0.01, r, z, TRIM, Surface.matte, 8);
  }
  limb(a: [number, number, number], b: [number, number, number], radius: number, color: Rgb) {
    const m = MeshBuilder.CreateTube('l', { path: [vec(...a), vec(...b)], radius, tessellation: 7, cap: Mesh.CAP_ALL }, this.scene);
    return this.add(m, color, Surface.matte);
  }
  ball(r: number, x: number, y: number, z: number, color: Rgb, kind: SurfaceKind = Surface.paint) {
    const m = MeshBuilder.CreateSphere('h', { diameter: r * 2, segments: 8 }, this.scene);
    m.position.set(x, y, z);
    return this.add(m, color, kind);
  }
}

export type CarStyle = 'sedan' | 'hatch' | 'carrier';
interface CarSpec {
  /** [z, half width, underside, top] nose → tail */
  body: [number, number, number, number][];
  /** [z, half width at the belt, half width at the roof, belt height, roof height] windscreen base → tail */
  cabin: [number, number, number, number, number][];
  axles: [number, number];
  wheel: number;
  pillars: number[];
}
const CARS: Record<CarStyle, CarSpec> = {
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
};

export function carParts(scene: Scene, style: CarStyle, paint: Rgb): Part[] {
  const b = new Builder(scene);
  const c = CARS[style];
  b.add(loft(scene, c.body.map(([z, w, y0, y1]) => ({ z, pts: shell(w, y0, y1) }))), paint);
  // Cabin: glass all round, then the painted roof skin and pillars just proud of it.
  const section = ([, wb, wr, yb, yr]: CarSpec['cabin'][number], grow = 0): [number, number][] => mirror([[wb + grow, yb - 0.04], [wr + grow, yr - 0.05], [wr - 0.09, yr + grow], [wr * 0.4, yr + 0.02 + grow]]);
  b.add(loft(scene, c.cabin.map((s) => ({ z: s[0], pts: section(s) })), { crease: true }), GLASS, Surface.glass);
  const roof = c.cabin.slice(1, -1);
  b.add(loft(scene, roof.map((s) => ({ z: s[0], pts: section(s, 0.012).slice(1, -1) })), { crease: true, caps: false }), paint);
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
      b.add(m, paint);
    };
    pillar(c.cabin[0]![0] - 0.05, c.cabin[1]![0], 0.09);
    for (const z of c.pillars) pillar(z, z, 0.08);
    pillar(c.cabin[c.cabin.length - 1]![0] + 0.08, c.cabin[c.cabin.length - 2]![0], 0.14);
    // door line, handles, mirror
    const belt = at(0)[3];
    for (const z of [c.pillars[0]!, c.axles[0] - 0.55]) b.box(0.006, belt * 0.62, 0.012, side * 0.9, belt * 0.6, z, TRIM, Surface.matte);
    b.box(0.02, 0.025, 0.16, side * 0.895, belt - 0.13, c.pillars[0]! + 0.2, STEEL, Surface.metal);
    b.box(0.17, 0.12, 0.09, side * 0.95, belt + 0.07, c.cabin[0]![0] - 0.42, paint);
    for (const z of c.axles) b.wheel(c.wheel, 0.2, side * 0.905, z, true);
    // lamps wrap the corners
    const nose = c.body[1]!;
    const tail = c.body[c.body.length - 2]!;
    const lampY = nose[3] - 0.09;
    b.box(0.34, 0.12, 0.2, side * (nose[1] - 0.17), lampY, nose[0] - 0.05, LAMP, Surface.headlamp).rotation.y = side * 0.35;
    b.box(0.26, style === 'sedan' ? 0.14 : 0.3, 0.12, side * (tail[1] - 0.11), tail[3] - 0.17, tail[0] + 0.01, TAIL, Surface.tail).rotation.y = -side * 0.3;
  }
  const front = c.body[0]!;
  const rear = c.body[c.body.length - 1]!;
  b.box(front[1] * 1.3, 0.1, 0.05, 0, front[3] - 0.02, front[0] - 0.005, TRIM, Surface.matte); // grille
  b.box(front[1] * 1.7, 0.12, 0.05, 0, front[2] + 0.02, front[0] - 0.04, TRIM, Surface.matte); // lower intake
  b.box(rear[1] * 1.9, 0.13, 0.05, 0, rear[2] - 0.02, rear[0] + 0.04, TRIM, Surface.matte); // rear bumper insert
  b.box(0.5, 0.11, 0.02, 0, front[2] + 0.13, front[0] + 0.01, PLATE_WHITE, Surface.matte);
  b.box(0.5, 0.11, 0.02, 0, rear[2] + 0.16, rear[0] - 0.01, PLATE_WHITE, Surface.matte);
  return b.parts;
}

export function lorryParts(scene: Scene): Part[] {
  const b = new Builder(scene);
  const { length: L, width: W } = TRAFFIC_TYPES.truck;
  const f = L / 2;
  const w = W / 2;
  const cab: Rgb = [0.78, 0.27, 0.02];
  const wood: Rgb = [0.36, 0.12, 0.035];
  const tarp: Rgb = [0.1, 0.13, 0.12];
  // Cab with a raked screen and a rounded roof.
  b.add(loft(scene, [
    { z: f - 0.02, pts: slab(w - 0.12, 0.62, 1.42, 0.08) },
    { z: f - 0.12, pts: slab(w - 0.04, 0.58, 1.6, 0.08) },
    { z: f - 0.42, pts: slab(w - 0.05, 0.58, 2.42, 0.12) },
    { z: f - 0.75, pts: slab(w - 0.05, 0.58, 2.6, 0.16) },
    { z: f - 1.95, pts: slab(w - 0.05, 0.58, 2.58, 0.16) },
  ], { crease: true }), cab);
  const screen = b.box(W - 0.42, 0.78, 0.03, 0, 1.98, f - 0.235, GLASS, Surface.glass);
  screen.rotation.x = -0.35;
  b.box(W - 0.3, 0.09, 0.3, 0, 2.52, f - 0.3, TRIM, Surface.matte); // visor
  b.box(W - 0.5, 0.42, 0.04, 0, 1.12, f - 0.01, TRIM, Surface.matte); // grille
  b.box(W - 0.06, 0.26, 0.22, 0, 0.6, f - 0.07, STEEL, Surface.metal); // bumper
  b.box(0.52, 0.13, 0.02, 0, 0.62, f + 0.045, PLATE_YELLOW, Surface.matte);
  // Chassis and slatted cargo body under a laced tarpaulin.
  b.box(0.9, 0.24, L - 1.9, 0, 0.8, -0.85, TRIM, Surface.matte);
  b.extrude(w - 0.03, 1.02, 1.16, -f + 0.05, f - 2.1, 0.02, TRIM, Surface.matte);
  b.extrude(w - 0.08, 1.12, 2.42, -f + 0.1, f - 2.12, 0.03, wood, Surface.matte);
  const cargo = L - 2.2;
  const ribs = 11;
  for (let i = 0; i <= ribs; i++) {
    const z = -f + 0.14 + (i * (cargo - 0.1)) / ribs;
    for (const s of [1, -1]) b.box(0.07, 1.34, 0.08, s * (w - 0.055), 1.77, z, cab, Surface.paint);
  }
  for (const y of [1.34, 1.74, 2.14, 2.42]) for (const s of [1, -1]) b.box(0.05, 0.06, cargo, s * (w - 0.06), y, -f + 0.1 + cargo / 2, cab, Surface.paint);
  const sag: { z: number; pts: [number, number][] }[] = [];
  for (let i = 0; i <= 12; i++) {
    const z = f - 2.1 - (i * (cargo + 0.02)) / 12;
    const y = 2.72 + (i % 3 === 0 ? 0.07 : -0.03) + 0.05 * Math.sin(i * 1.7);
    sag.push({ z, pts: mirror([[w - 0.02, 2.3], [w - 0.03, 2.48], [w - 0.3, y - 0.05], [0.35, y + 0.06]]) });
  }
  b.add(loft(scene, sag), tarp, Surface.matte);
  // Tailgate boards, lamps, plate, mud flaps.
  for (let i = 0; i < 4; i++) b.box(W - 0.24, 0.26, 0.05, 0, 1.32 + i * 0.31, -f + 0.09, i % 2 ? cab : wood, Surface.matte);
  b.box(W - 0.1, 0.13, 0.1, 0, 0.66, -f + 0.1, STEEL, Surface.metal);
  b.box(0.52, 0.13, 0.02, 0, 0.92, -f + 0.03, PLATE_YELLOW, Surface.matte);
  for (const s of [1, -1]) {
    b.box(0.2, 0.16, 0.05, s * (w - 0.24), 1.03, f - 0.005, LAMP, Surface.headlamp);
    b.box(0.26, 0.12, 0.05, s * (w - 0.26), 0.9, -f + 0.05, TAIL, Surface.tail);
    b.box(0.03, 0.66, 0.72, s * (w - 0.045), 1.95, f - 0.98, GLASS, Surface.glass);
    b.box(0.09, 0.36, 0.16, s * (w - 0.02), 1.95, f - 0.36, TRIM, Surface.matte);
    b.box(0.44, 0.42, 0.02, s * (w - 0.28), 0.42, -f + 0.55, TRIM, Surface.matte);
    b.box(0.34, 0.42, 1.1, s * (w - 0.28), 0.74, 0.6, STEEL, Surface.metal); // fuel tank / battery box
    b.wheel(0.49, 0.28, s * (w - 0.03), f - 1.25);
    b.wheel(0.49, 0.5, s * (w - 0.03), -f + 1.55);
    b.wheel(0.49, 0.5, s * (w - 0.03), -f + 2.65);
  }
  return b.parts;
}

export function busParts(scene: Scene): Part[] {
  const b = new Builder(scene);
  const { length: L, width: W } = TRAFFIC_TYPES.bus;
  const f = L / 2;
  const w = W / 2;
  const lower: Rgb = [0.5, 0.035, 0.025];
  const upper: Rgb = [0.72, 0.68, 0.58];
  const body = (y0: number, y1: number, r: number, c: Rgb) =>
    b.add(loft(scene, [
      { z: f - 0.02, pts: slab(w - 0.14, y0, y1, r) },
      { z: f - 0.1, pts: slab(w - 0.03, y0, y1, r) },
      { z: f - 0.35, pts: slab(w, y0, y1, r) },
      { z: -f + 0.15, pts: slab(w, y0, y1, r) },
      { z: -f + 0.02, pts: slab(w - 0.06, y0, y1, r) },
    ], { crease: true }), c);
  body(0.42, 1.36, 0.05, lower);
  body(1.34, 3.02, 0.2, upper);
  // Open sliding windows in a dark band, with pillars and safety bars.
  const bays = 9;
  const z0 = -f + 0.55;
  const span = L - 2.4;
  for (const s of [1, -1]) {
    for (let i = 0; i < bays; i++) {
      const z = z0 + ((i + 0.5) * span) / bays;
      b.box(0.02, 0.86, span / bays - 0.13, s * (w + 0.002), 1.95, z, GLASS, Surface.glass);
      b.box(0.028, 0.86, 0.03, s * (w + 0.005), 1.95, z, STEEL, Surface.metal);
      for (const y of [1.72, 1.9]) b.box(0.03, 0.018, span / bays - 0.13, s * (w + 0.008), y, z, STEEL, Surface.metal);
    }
    b.box(0.03, 0.07, L - 0.7, s * (w + 0.003), 1.4, -0.05, PLATE_YELLOW, Surface.paint);
    b.box(0.03, 0.05, L - 0.7, s * (w + 0.003), 0.86, -0.05, upper, Surface.paint);
    b.box(0.32, 0.15, 0.04, s * (w - 0.36), 0.78, f, LAMP, Surface.headlamp);
    b.box(0.16, 0.34, 0.04, s * (w - 0.18), 1.02, -f, TAIL, Surface.tail);
    b.box(0.08, 0.34, 0.18, s * (w + 0.08), 2.05, f - 0.12, TRIM, Surface.matte);
    b.wheel(0.5, 0.28, s * (w + 0.005), f - 2.35, true);
    b.wheel(0.5, 0.42, s * (w + 0.005), -f + 3.0, true);
  }
  // Doors on the left (kerb) side.
  for (const z of [f - 1.05, -f + 1.55]) b.box(0.04, 1.98, 0.95, -(w + 0.004), 1.5, z, TRIM, Surface.glass);
  b.box(W - 0.4, 1.08, 0.04, 0, 1.92, f - 0.02, GLASS, Surface.glass);
  b.box(0.04, 1.08, 0.05, 0, 1.92, f - 0.01, upper, Surface.paint);
  b.box(W - 0.7, 0.3, 0.04, 0, 2.72, f - 0.015, [0.03, 0.03, 0.03], Surface.matte); // route board
  b.box(W - 1.05, 0.13, 0.05, 0, 2.72, f, [0.85, 0.42, 0.04], Surface.headlamp);
  b.box(W - 0.1, 0.24, 0.12, 0, 0.5, f - 0.02, TRIM, Surface.matte);
  b.box(W - 0.6, 0.72, 0.04, 0, 2.1, -f + 0.01, GLASS, Surface.glass);
  b.box(W - 0.1, 0.22, 0.1, 0, 0.5, -f + 0.03, TRIM, Surface.matte);
  b.box(0.9, 0.42, 0.03, 0, 1.0, -f + 0.01, TRIM, Surface.matte); // engine grille
  b.box(0.52, 0.12, 0.03, 0, 0.68, -f, PLATE_YELLOW, Surface.matte);
  b.box(1.5, 0.14, 2.2, 0, 3.05, 0.6, upper, Surface.paint); // roof vent
  return b.parts;
}

export function autoParts(scene: Scene): Part[] {
  const b = new Builder(scene);
  const yellow: Rgb = [0.83, 0.42, 0.012];
  const hood: Rgb = [0.02, 0.021, 0.022];
  const khaki: Rgb = [0.28, 0.2, 0.1];
  const skin: Rgb = [0.2, 0.095, 0.05];
  // Narrow curved nose, low floor, wide rear body.
  b.add(loft(scene, [
    { z: 1.33, pts: shell(0.16, 0.46, 0.78) },
    { z: 1.25, pts: shell(0.3, 0.36, 0.95) },
    { z: 1.05, pts: shell(0.45, 0.3, 1.04) },
    { z: 0.82, pts: shell(0.58, 0.27, 1.06) },
    { z: 0.76, pts: shell(0.6, 0.26, 0.46) },
  ]), yellow);
  b.extrude(0.62, 0.26, 0.42, -0.5, 0.78, 0.04, yellow);
  b.add(loft(scene, [
    { z: -0.42, pts: shell(0.65, 0.26, 0.86) },
    { z: -0.9, pts: shell(0.67, 0.28, 0.98) },
    { z: -1.22, pts: shell(0.63, 0.34, 0.98) },
    { z: -1.34, pts: shell(0.54, 0.44, 0.86) },
  ]), yellow);
  // Canvas hood stretched over hoops.
  const hoop = (w: number, y: number): [number, number][] => mirror([[w, y - 0.26], [w - 0.03, y - 0.1], [w - 0.16, y], [w * 0.4, y + 0.05]]);
  b.add(loft(scene, [{ z: 0.86, pts: hoop(0.58, 1.68) }, { z: 0.4, pts: hoop(0.63, 1.74) }, { z: -0.2, pts: hoop(0.64, 1.7) }, { z: -0.75, pts: hoop(0.65, 1.74) }, { z: -1.2, pts: hoop(0.63, 1.62) }]), hood, Surface.matte);
  const back = b.box(1.24, 0.72, 0.05, 0, 1.28, -1.24, hood, Surface.matte);
  back.rotation.x = 0.06;
  b.box(0.52, 0.2, 0.02, 0, 1.4, -1.275, GLASS, Surface.glass);
  const screen = b.box(1.06, 0.58, 0.025, 0, 1.36, 0.88, GLASS, Surface.glass);
  screen.rotation.x = -0.14;
  // Passenger bench, driver in khaki, handlebar.
  b.box(1.16, 0.16, 0.42, 0, 0.72, -0.62, [0.12, 0.02, 0.018], Surface.matte);
  b.box(1.16, 0.5, 0.1, 0, 1.0, -0.86, [0.12, 0.02, 0.018], Surface.matte);
  b.limb([0, 0.72, 0.16], [0, 1.16, 0.22], 0.17, khaki);
  b.limb([0.18, 1.12, 0.22], [0.28, 0.98, 0.58], 0.045, khaki);
  b.limb([-0.18, 1.12, 0.22], [-0.28, 0.98, 0.58], 0.045, khaki);
  b.limb([-0.3, 1.0, 0.6], [0.3, 1.0, 0.6], 0.018, TRIM);
  b.ball(0.115, 0, 1.4, 0.25, skin, Surface.matte);
  b.ball(0.118, 0, 1.43, 0.225, [0.01, 0.009, 0.008], Surface.matte);
  for (const s of [1, -1]) {
    b.limb([s * 0.57, 1.0, 0.84], [s * 0.57, 1.5, 0.8], 0.022, TRIM);
    b.limb([s * 0.63, 0.86, -0.4], [s * 0.63, 1.5, -0.4], 0.02, TRIM);
    b.box(0.13, 0.1, 0.04, s * 0.5, 0.62, -1.31, TAIL, Surface.tail);
    b.wheel(0.23, 0.13, s * 0.655, -0.88, true);
  }
  b.disc(0.23, 0.12, 0, 0.23, 1.06, RUBBER, Surface.matte);
  b.box(0.2, 0.2, 0.05, 0, 0.82, 1.32, LAMP, Surface.headlamp);
  b.box(0.42, 0.1, 0.02, 0, 0.6, -1.345, PLATE_YELLOW, Surface.matte);
  return b.parts;
}

export function motorcycleParts(scene: Scene, paint: Rgb, shirt: Rgb): Part[] {
  const b = new Builder(scene);
  const f = TRAFFIC_TYPES.motorcycle.length / 2 - 0.36;
  const jeans: Rgb = [0.035, 0.05, 0.1];
  const skin: Rgb = [0.24, 0.12, 0.065];
  for (const z of [f, -f + 0.04]) {
    b.disc(0.31, 0.1, 0.0, 0.31, z, RUBBER, Surface.matte, 20);
    b.disc(0.2, 0.11, 0.0, 0.31, z, STEEL, Surface.metal, 12);
  }
  // Fork, frame, engine, exhaust.
  for (const s of [1, -1]) {
    b.limb([s * 0.08, 0.31, f], [s * 0.08, 0.98, f - 0.28], 0.024, STEEL);
    b.limb([s * 0.07, 0.31, -f + 0.04], [s * 0.1, 0.66, -0.3], 0.025, TRIM);
  }
  b.box(0.26, 0.32, 0.42, 0, 0.45, 0.05, STEEL, Surface.metal);
  b.limb([0.15, 0.32, 0.15], [0.17, 0.36, -0.88], 0.045, STEEL);
  // Tank, side panel, seat, tail.
  b.add(loft(scene, [{ z: 0.42, pts: shell(0.1, 0.74, 0.9) }, { z: 0.26, pts: shell(0.16, 0.66, 0.98) }, { z: -0.02, pts: shell(0.15, 0.62, 0.94) }, { z: -0.16, pts: shell(0.1, 0.62, 0.84) }]), paint);
  b.add(loft(scene, [{ z: -0.1, pts: shell(0.12, 0.76, 0.86) }, { z: -0.4, pts: shell(0.15, 0.78, 0.88) }, { z: -0.78, pts: shell(0.11, 0.82, 0.92) }]), TRIM, Surface.matte);
  b.add(loft(scene, [{ z: -0.2, pts: shell(0.13, 0.55, 0.77) }, { z: -0.6, pts: shell(0.12, 0.62, 0.82) }, { z: -0.9, pts: shell(0.06, 0.76, 0.86) }]), paint);
  b.limb([-0.33, 1.04, 0.4], [0.33, 1.04, 0.4], 0.018, TRIM);
  b.ball(0.095, 0, 0.92, 0.55, LAMP, Surface.headlamp);
  b.box(0.13, 0.06, 0.04, 0, 0.8, -0.93, TAIL, Surface.tail);
  b.box(0.2, 0.14, 0.02, 0, 0.6, -0.97, PLATE_WHITE, Surface.matte);
  // Rider: leaning slightly forward, knees at the tank, boots on the pegs.
  b.limb([0, 0.92, -0.22], [0, 1.36, -0.08], 0.165, shirt);
  b.limb([-0.17, 1.37, -0.08], [0.17, 1.37, -0.08], 0.075, shirt);
  for (const s of [1, -1]) {
    b.limb([s * 0.1, 0.92, -0.2], [s * 0.2, 0.82, 0.2], 0.08, jeans);
    b.limb([s * 0.2, 0.82, 0.2], [s * 0.19, 0.4, 0.02], 0.06, jeans);
    b.box(0.09, 0.08, 0.26, s * 0.2, 0.34, 0.08, TRIM, Surface.matte);
    b.limb([s * 0.21, 1.36, -0.07], [s * 0.27, 1.12, 0.14], 0.048, shirt);
    b.limb([s * 0.27, 1.12, 0.14], [s * 0.27, 1.06, 0.38], 0.036, skin);
  }
  b.ball(0.145, 0, 1.6, -0.02, paint);
  b.box(0.22, 0.1, 0.06, 0, 1.6, 0.105, GLASS, Surface.glass);
  return b.parts;
}
