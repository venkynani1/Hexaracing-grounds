import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  type Scene,
} from '@babylonjs/core';
import { LANDMARKS } from '@redline/shared';

// Hand-built silhouettes and original architectural details, scaled to the game road graph.
// Merge repeating static parts per material. Only instantiate a site when a driver approaches it.
type Site = (typeof LANDMARKS)[number];
class SiteModel {
  root: TransformNode;
  mats = new Map<string, StandardMaterial>();
  parts = new Map<StandardMaterial, Mesh[]>();
  lights: StandardMaterial[] = [];
  constructor(
    private scene: Scene,
    place: Site,
  ) {
    this.root = new TransformNode(place.id, scene);
    if (place.id === 'central') this.central();
    if (place.id === 'marina') this.marina();
    if (place.id === 'tidel') this.tidel();
    for (const [mat, parts] of this.parts) {
      const m = parts.length === 1 ? parts[0]! : Mesh.MergeMeshes(parts, true, true)!;
      m.material = mat;
      m.isPickable = false;
      m.parent = this.root;
      m.receiveShadows = true;
    }
    this.root.position.set(place.x, 0, place.z);
    this.root.rotation.y = place.rot;
  }
  mat(col: string) {
    let m = this.mats.get(col);
    if (m) return m;
    m = new StandardMaterial('site-' + col, this.scene);
    m.diffuseColor = Color3.FromHexString(col).toLinearSpace();
    m.specularColor = new Color3(0.07, 0.07, 0.07);
    this.mats.set(col, m);
    return m;
  }
  add(mesh: Mesh, m: StandardMaterial, x: number, y: number, z: number) {
    mesh.position.set(x, y, z);
    if (!this.parts.has(m)) this.parts.set(m, []);
    this.parts.get(m)!.push(mesh);
    return mesh;
  }
  box(color: string, x: number, y: number, z: number, width: number, height: number, depth: number) {
    return this.add(MeshBuilder.CreateBox('site', { width, height, depth }, this.scene), this.mat(color), x, y, z);
  }
  drum(col: string, x: number, y: number, z: number, base: number, top: number, height: number, sides = 24) {
    return this.add(
      MeshBuilder.CreateCylinder(
        'spire',
        { diameterBottom: base, diameterTop: top, height, tessellation: sides },
        this.scene,
      ),
      this.mat(col),
      x,
      y,
      z,
    );
  }
  panel(
    name: string,
    w: number,
    h: number,
    draw: (c: CanvasRenderingContext2D, w: number, h: number) => void,
    lit = false,
  ) {
    const tex = new DynamicTexture(name, { width: w, height: h }, this.scene, true);
    const c = tex.getContext() as unknown as CanvasRenderingContext2D;
    draw(c, w, h);
    tex.update();
    const m = this.mat('#ffffff').clone(name)!;
    m.diffuseTexture = tex;
    m.specularColor = Color3.Black();
    if (lit) {
      m.emissiveTexture = tex;
      this.lights.push(m);
    }
    return m;
  }
  plane(mat: StandardMaterial, x: number, y: number, z: number, w: number, h: number, rot = 0) {
    const p = this.add(
      MeshBuilder.CreatePlane('detail', { width: w, height: h, sideOrientation: Mesh.DOUBLESIDE }, this.scene),
      mat,
      x,
      y,
      z,
    );
    p.rotation.y = rot;
    return p;
  }
  label(text: string, background: string, color: string) {
    return this.panel(
      text,
      1024,
      128,
      (c, w, h) => {
        c.fillStyle = background;
        c.fillRect(0, 0, w, h);
        c.strokeStyle = color;
        c.lineWidth = 5;
        c.strokeRect(8, 8, w - 16, h - 16);
        c.fillStyle = color;
        c.font = 'bold 86px sans-serif';
        c.textAlign = 'center';
        c.fillText(text, w / 2, 94, w - 64);
      },
      true,
    );
  }
  central() {
    const red = '#90382d',
      cream = '#ffefd2',
      roof = '#543437';
    const arches = this.panel('station masonry', 2048, 512, (c, w, h) => {
      c.fillStyle = red;
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#742e2744';
      for (let y = 0; y < h; y += 8) for (let x = (y % 16) * 1.5; x < w; x += 24) c.fillRect(x, y, 22, 7);
      for (let i = 0; i < 14; i++)
        for (let row = 0; row < 2; row++) {
          const x = ((i + 0.5) * w) / 14,
            y = 193 + row * 270;
          c.beginPath();
          c.moveTo(x - 40, y + 33);
          c.lineTo(x - 40, y - 62);
          c.quadraticCurveTo(x - 40, y - 100, x, y - 136);
          c.quadraticCurveTo(x + 40, y - 100, x + 40, y - 62);
          c.lineTo(x + 40, y + 33);
          c.closePath();
          c.fillStyle = '#1e2633';
          c.fill();
          c.strokeStyle = cream;
          c.lineWidth = 12;
          c.stroke();
          c.fillStyle = '#877d72';
          c.fillRect(x - 3, y - 120, 6, 150);
          c.fillRect(x - 40, y - 56, 80, 4);
          c.fillStyle = cream;
          c.fillRect(x - 61, y + 35, 122, 8);
        }
      c.fillStyle = cream;
      for (const y of [0, 15, 239, 254, 497]) c.fillRect(0, y, w, 7);
    });
    this.box(red, 0, 7.5, 0, 100, 15, 20);
    for (const side of [-1, 1]) {
      this.plane(arches, 0, 7.5, side * 11.1, 102.3, 15, side === 1 ? Math.PI : 0);
      this.plane(arches, side * 51.1, 7.5, 0, 22, 15, (-side * Math.PI) / 2);
      this.box(roof, 0, 16.8, side * 5.5, 102, 1.1, 12).rotation.x = side * 0.31;
      for (let i = -7; i <= 7; i++) this.box(cream, i * 7.18, 7.5, side * 11.25, 0.48, 15, 0.52);
    }
    const clock = this.panel(
      'Central clock',
      256,
      256,
      (c, w, h) => {
        c.fillStyle = red;
        c.fillRect(0, 0, w, h);
        c.translate(128, 128);
        c.beginPath();
        c.arc(0, 0, 119, 0, 2 * Math.PI);
        c.fillStyle = cream;
        c.fill();
        c.lineWidth = 8;
        c.strokeStyle = '#462d29';
        c.stroke();
        c.fillStyle = '#151925';
        for (let i = 0; i < 12; i++) {
          c.fillRect(-4, -105, 8, 20);
          c.rotate(Math.PI / 6);
        }
        c.beginPath();
        c.moveTo(-52, -32);
        c.lineTo(0, 0);
        c.lineTo(55, -64);
        c.lineWidth = 11;
        c.stroke();
      },
      true,
    );
    for (const x of [-48, -26, 0, 26, 48]) {
      const main = x === 0,
        b = main ? 9 : 5,
        h = main ? 32 : Math.abs(x) > 30 ? 21 : 18;
      this.box(red, x, h / 2, -7.6, b, h, b + 3);
      this.box('#322427', x, 3.35, -9.4 - b / 2, b * 0.71, 6.7, 0.16);
      for (const s of [-1, 1]) this.box(cream, x + s * (b / 2 - 0.25), h / 2, -9.26 - b / 2, 0.55, h, 0.45);
      for (const y of [7.6, 15, h - 0.6, h]) this.box(cream, x, y, -7.6, b + 0.9, 0.48, b + 3.6);
      this.drum(roof, x, h + 0.6, -7, b * 1.5, b * 1.5, 1, 4).rotation.y = Math.PI / 4;
      this.drum(cream, x, h + (main ? 6 : 3.8), -7, b * 1.58, 0.2, main ? 11 : 7, 4).rotation.y = Math.PI / 4;
      this.drum(roof, x, h + (main ? 12 : 8), -7, 0.35, 0.12, 3);
      for (let k = -1; k <= 1; k++)
        this.box('#292131', x + k * b * 0.245, main ? 19 : 11.2, -9.24 - b / 2, b * 0.14, main ? 5 : 3, 0.25);
      if (!main) this.box(cream, x, 14.6, -9.4 - b / 2, b * 0.92, 0.27, 0.4);
      if (main)
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          this.plane(clock, -Math.sin(a) * 4.6, 26.6, -7.6 - Math.cos(a) * 6.15, 7.1, 7.1, a);
        }
    }
    this.plane(this.label('CHENNAI CENTRAL', '#132b51', '#fff3d0'), 0, 12, -13.95, 25, 3.2);
    this.box('#e9c4a5', 0, 6, -13, 39, 0.6, 7);
    for (let i = -3; i <= 3; i++) this.box(cream, i * 6, 3, -16, 0.45, 6, 0.45);
  }
  marina() {
    const red = '#d63320',
      white = '#fff6dd',
      iron = '#223649';
    this.mat(red).emissiveColor.set(0.28, 0.014, 0.006);
    this.mat(white).emissiveColor.set(0.55, 0.48, 0.39);
    for (let i = 0; i < 7; i++)
      this.drum(i % 2 ? white : red, 0, 3 + i * 6, 0, 13 - i * 0.72, 13 - (i + 1) * 0.72, 6, 3).rotation.y = 0.3;
    for (let i = 0; i < 13; i++) this.box(iron, -3.8 + i * 0.18, 2 + i * 3, -0.4, 0.65, 1.45, 3.25);
    this.drum(white, 0, 42, 0, 10, 10, 1.2);
    this.drum(iron, 0, 43, 0, 6, 6, 1.3);
    this.drum('#ffdc88', 0, 45, 0, 4.7, 4.7, 2.6);
    this.lights.push(this.mat('#ffdc88'));
    this.drum(red, 0, 47, 0, 6, 0.8, 2);
    this.drum(iron, 0, 49, 0, 0.22, 0.08, 3);
    for (let i = 0; i < 16; i++)
      this.drum(iron, 4.8 * Math.cos((i * Math.PI) / 8), 43.15, 4.8 * Math.sin((i * Math.PI) / 8), 0.09, 0.09, 1.2, 5);
    this.drum(iron, 0, 43.8, 0, 9.9, 9.9, 0.13);
    this.box(white, 0, 2, 0, 12, 4, 12);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 17; i++) {
        const z = side * (18 + 6 * i);
        this.box(white, 5, 0.69, z, 0.4, 1.44, 0.4);
        this.box(red, 5, 1.47, z, 0.55, 0.19, 0.55);
        this.box(iron, 5, 0.8, z + side * 3, 0.12, 0.12, 6);
        this.box(iron, 5, 1.2, z + side * 3, 0.12, 0.12, 6);
      }
    }
    this.plane(this.label('MARINA LIGHTHOUSE', '#112c49', '#fff3d0'), -6.6, 2.65, 0, 12, 1.5, Math.PI / 2);
    // A shore beyond the public road, with separate sand, water and surf strips.
    this.box('#d7b782', 63, -0.24, 0, 243, 0.13, 940);
    this.box('#25859c', 570, -0.23, 0, 774, 0.18, 1100);
    for (let j = 0; j < 7; j++) this.box('#cee9e3', 187 + j * 10, -0.11, 0, 1.3, 0.07, 1010);
  }
  tidel() {
    const glass = '#386780',
      trim = '#d8dbd4';
    this.mat(trim).emissiveColor.set(0.28, 0.29, 0.32);
    this.mat(glass).emissiveColor.set(0.045, 0.12, 0.18);
    this.mat('#214054').emissiveColor.set(0.02, 0.06, 0.11);
    this.box(glass, 0, 24, 0, 150, 48, 76);
    for (let s of [-1, 1]) {
      for (let i = 0; i < 14; i++) {
        this.box(trim, 0, 1 + 3.55 * i, 38.2 * s, 151, 0.74, 1.4);
        this.box(trim, 75.2 * s, 1 + 3.55 * i, 0, 1.4, 0.74, 76);
      }
      for (let i = -12; i <= 12; i++) this.box(trim, i * 6, 24, 38.5 * s, 0.43, 48, 0.8);
      for (const x of [-62, -19, 19, 62]) this.box(trim, x, 25, 38.5 * s, 3.1, 50, 3.5);
      this.box(trim, 0, 50, 0, 152, 1.5, 77);
      this.box('#214054', 0, 25, 40 * s, 30, 52, 6);
      this.plane(this.label('TIDEL PARK', '#104069', '#f1fbff'), 0, 47, 43.2 * s, 29, 4.6, s > 0 ? Math.PI : 0);
      for (let z = -30; z <= 30; z += 6) this.box(trim, s * 75.7, 24, z, 0.9, 48, 0.38);
      this.plane(this.label('TIDEL PARK', '#104069', '#f1fbff'), s * 76.3, 45, 0, 38, 5, (-s * Math.PI) / 2);
    }
  }
  lighting(d: number) {
    for (const m of this.lights) m.emissiveColor.set(0.25 + d * 0.72, 0.21 + d * 0.62, 0.16 + d * 0.36);
  }
}
export class ChennaiLandmarks {
  private models = new Map<string, SiteModel>();
  constructor(private scene: Scene) {}
  update(x: number, z: number, night: number) {
    for (const site of LANDMARKS) {
      const near = (site.x - x) ** 2 + (site.z - z) ** 2 < 760 ** 2;
      let m = this.models.get(site.id);
      if (!m && near) {
        m = new SiteModel(this.scene, site);
        this.models.set(site.id, m);
      }
      if (m) {
        m.root.setEnabled(near);
        if (near) m.lighting(night);
      }
    }
  }
}
