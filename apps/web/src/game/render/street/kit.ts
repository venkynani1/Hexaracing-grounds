/** Small-part modelling in metres: places boxes, panels, discs and cables in a local frame and merges them into one `Geo`. */
import type { Geo } from '../geo';
import { TILE, type Rect } from './atlas';

export type Rgb = [number, number, number];
type P3 = [number, number, number];

/** '#rrggbb' to the linear colour the vertex buffers hold. */
export const hex = (h: string): Rgb => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2) as Rgb;
const WHITE: Rgb = [1, 1, 1];

export class Kit {
  private x = 0;
  private y = 0;
  private z = 0;
  private c = 1;
  private s = 0;
  constructor(readonly geo: Geo) {
    geo.col ??= [];
  }

  /** Local +z points along `yaw` (0 = north, clockwise), +x to the right of it. */
  at(x: number, z: number, yaw: number, y = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
    return this;
  }

  world(lx: number, lz: number): [number, number] {
    return [this.x + lx * this.c + lz * this.s, this.z - lx * this.s + lz * this.c];
  }

  /** Corners as seen from the front: bottom right, bottom left, top left, top right (local +x is on the viewer's left when the face looks along +z). */
  quad(a: P3, b: P3, c: P3, d: P3, r: Rect = TILE.plain, col: Rgb = WHITE, both = false) {
    const g = this.geo;
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as P3;
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as P3;
    const n: P3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const L = Math.hypot(...n) || 1;
    const base = g.pos.length / 3;
    const uv = [r[2], r[1], r[0], r[1], r[0], r[3], r[2], r[3]];
    [a, b, c, d].forEach((p, i) => {
      const [wx, wz] = this.world(p[0], p[2]);
      g.pos.push(wx, this.y + p[1], wz);
      g.nrm.push((n[0] * this.c + n[2] * this.s) / L, n[1] / L, (-n[0] * this.s + n[2] * this.c) / L);
      g.uv.push(uv[i * 2]!, uv[i * 2 + 1]!);
      g.col!.push(col[0], col[1], col[2], 1);
    });
    g.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
    if (both) this.quad(b, a, d, c, r, col);
  }

  /** Upright panel facing local +z. */
  panel(x: number, y0: number, z: number, w: number, h: number, r: Rect, col: Rgb = WHITE, both = false) {
    this.quad([x - w / 2, y0, z], [x + w / 2, y0, z], [x + w / 2, y0 + h, z], [x - w / 2, y0 + h, z], r, col, both);
  }

  /** Flat on the ground, top of the picture towards local +z. */
  floor(x: number, y: number, z: number, w: number, d: number, r: Rect, col: Rgb = WHITE) {
    this.quad([x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2], r, col);
  }

  /** Box centred on (x, z), standing on y0. `faces` picks which sides exist: f(ront) k(back) l r t b. */
  box(x: number, y0: number, z: number, w: number, h: number, d: number, col: Rgb = WHITE, faces = 'fklrt', front?: Rect) {
    const [x0, x1, y1, z0, z1] = [x - w / 2, x + w / 2, y0 + h, z - d / 2, z + d / 2];
    for (const f of faces) {
      if (f === 'f') this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], front, front ? WHITE : col);
      else if (f === 'k') this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], undefined, col);
      else if (f === 'l') this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], undefined, col);
      else if (f === 'r') this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], undefined, col);
      else if (f === 't') this.quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], undefined, col);
      else this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], undefined, col);
    }
  }

  /** Upright cylinder or cone with `n` sides, shaded round. */
  tube(x: number, y0: number, z: number, r: number, h: number, col: Rgb, n = 6, top = r) {
    const p = (i: number, rr: number, y: number): P3 => [x + Math.cos((i / n) * 2 * Math.PI) * rr, y, z + Math.sin((i / n) * 2 * Math.PI) * rr];
    for (let i = 0; i < n; i++) {
      this.quad(p(i, r, y0), p(i + 1, r, y0), p(i + 1, top, y0 + h), p(i, top, y0 + h), undefined, col);
      const nrm = this.geo.nrm;
      [i, i + 1, i + 1, i].forEach((q, c) => {
        const [cx, cz] = [Math.cos((q / n) * 2 * Math.PI), Math.sin((q / n) * 2 * Math.PI)];
        const o = nrm.length - 12 + c * 3;
        nrm[o] = cx * this.c + cz * this.s;
        nrm[o + 1] = 0;
        nrm[o + 2] = -cx * this.s + cz * this.c;
      });
      this.quad(p(i, top, y0 + h), [x, y0 + h, z], [x, y0 + h, z], p(i + 1, top, y0 + h), undefined, col);
    }
  }

  /** Wheel standing on y0 in the local y-z plane: tyre, and a lighter rim on both sides. */
  wheel(x: number, y0: number, z: number, r: number, w: number, tyre: Rgb, rim: Rgb) {
    const n = 8;
    const p = (i: number, dx: number, k = 1): P3 => [x + dx, y0 + r + Math.cos((i / n) * 2 * Math.PI) * r * k, z + Math.sin((i / n) * 2 * Math.PI) * r * k];
    for (let i = 0; i < n; i++) {
      this.quad(p(i, w / 2), p(i, -w / 2), p(i + 1, -w / 2), p(i + 1, w / 2), undefined, tyre);
      if (i % 2) continue;
      for (const s of [1, -1]) {
        const [a, c] = s > 0 ? [i, i + 2] : [i + 2, i];
        this.quad([x + (s * w) / 2, y0 + r, z], p(a, (s * w) / 2), p(i + 1, (s * w) / 2), p(c, (s * w) / 2), undefined, tyre);
        this.quad([x + s * (w / 2 + 0.005), y0 + r, z], p(a, s * (w / 2 + 0.005), 0.62), p(i + 1, s * (w / 2 + 0.005), 0.62), p(c, s * (w / 2 + 0.005), 0.62), undefined, rim);
      }
    }
  }
}

/** Hanging wire between two world points, as an upright ribbon seen from both sides. */
export function cable(g: Geo, a: P3, b: P3, sag: number, width: number, col: Rgb, steps = 4) {
  const k = new Kit(g).at(0, 0, 0);
  const p = (t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i < steps; i++) {
    const [s, e] = [p(i / steps), p((i + 1) / steps)];
    k.quad([s[0], s[1], s[2]], [e[0], e[1], e[2]], [e[0], e[1] + width, e[2]], [s[0], s[1] + width, s[2]], undefined, col, true);
  }
}
