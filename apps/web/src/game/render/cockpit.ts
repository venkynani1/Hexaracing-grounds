/**
 * The driver's view: a live instrument screen on the model's own dashboard, and working mirrors.
 * All three mirrors are strips of one small picture taken backwards from the car, refreshed every few frames,
 * so they cost one extra pass and only while this view is on.
 */
import { AbstractMesh, Color3, DynamicTexture, FreeCamera, Frustum, Matrix, Mesh, MeshBuilder, PBRMaterial, type Plane, RenderTargetTexture, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from '@babylonjs/core';
import { ENGINE } from '@redline/shared';

/** The driver sits in the middle of this car. Eye position in the car's own space, metres. */
export const EYE = new Vector3(0, 0.99, -0.02);
/** How far the steering wheel turns at full lock, radians (a quick rack: about a third of a turn each way). */
export const WHEEL_LOCK = 2.1;

export interface Gauges {
  /** m/s */
  speed: number;
  rpm: number;
  gear: string;
  fuel: number;
}


export class Cockpit {
  private readonly root: TransformNode;
  private readonly screen: DynamicTexture;
  private readonly rear: RenderTargetTexture;
  private readonly eye: FreeCamera;
  private readonly own: Set<AbstractMesh>;
  /** the car's windows: tinted for the outside view, so they are taken out of the driver's */
  private readonly windows: AbstractMesh[];
  private readonly list: AbstractMesh[] = [];
  private readonly faces: Mesh[] = [];
  private readonly glass: { raw: PBRMaterial; final: StandardMaterial };
  private shown = '';
  private on = false;

  constructor(private readonly scene: Scene, private readonly car: TransformNode, body: TransformNode) {
    this.root = new TransformNode('cockpit', scene);
    this.root.parent = body;

    // Instrument screen: laid over the printed one of the model (its corners, measured, moved 4 mm towards the driver).
    this.screen = new DynamicTexture('gauges', { width: 512, height: 128 }, scene, true);
    const glass = new Mesh('gauges', scene);
    const vd = new VertexData();
    vd.positions = [-0.17, 0.702, 0.996, 0.17, 0.702, 0.996, 0.134, 0.779, 1.01, -0.134, 0.779, 1.01];
    vd.uvs = [0, 0, 1, 0, 0.9, 1, 0.1, 1];
    vd.indices = [0, 1, 2, 0, 2, 3];
    vd.applyToMesh(glass);
    glass.parent = this.root;
    glass.material = this.lit('gauges-mat', this.screen);

    this.eye = new FreeCamera('mirror-eye', Vector3.Zero(), scene, false);
    this.eye.fov = 0.5;
    this.eye.minZ = 0.4;
    this.eye.maxZ = 4000;
    this.eye.freezeProjectionMatrix(Matrix.PerspectiveFovLH(this.eye.fov, 768 / 160, this.eye.minZ, this.eye.maxZ));
    this.rear = new RenderTargetTexture('mirrors', { width: 768, height: 160 }, scene, false);
    this.rear.activeCamera = this.eye;
    this.rear.clearColor = scene.clearColor;
    this.rear.getCustomRenderList = () => this.list;

    const shell = new PBRMaterial('mirror-shell', scene);
    shell.albedoColor = new Color3(0.02, 0.02, 0.022);
    shell.metallic = 0;
    shell.roughness = 0.55;
    // With the camera finish on, the picture arrives as raw light and needs the same treatment as the scene; without it, it is final.
    const raw = new PBRMaterial('mirror-raw', scene);
    raw.unlit = true;
    raw.albedoTexture = this.rear;
    raw.fogEnabled = false;
    const reflect = this.lit('mirror-glass', this.rear);
    this.glass = { raw, final: reflect };
    // Centre mirror on the roof rail; a door mirror screen low in each corner of the windscreen.
    this.mirror(0, 1.054, 0.5, 0.21, 0.036, 0, [0.3, 0.7], reflect, shell);
    this.mirror(-0.43, 0.875, 0.8, 0.15, 0.085, -0.42, [0, 0.36], reflect, shell);
    this.mirror(0.43, 0.875, 0.8, 0.15, 0.085, 0.42, [0.64, 1], reflect, shell);
    this.own = new Set(car.getChildMeshes());
    this.windows = [...this.own].filter((m) => m.material?.name === 'Glass');
    this.root.setEnabled(false);
  }

  private lit(name: string, tex: DynamicTexture | RenderTargetTexture) {
    const m = new StandardMaterial(name, this.scene);
    m.emissiveTexture = tex;
    m.emissiveColor = m.diffuseColor = m.specularColor = Color3.Black();
    m.disableLighting = true;
    m.fogEnabled = false;
    m.backFaceCulling = false;
    return m;
  }

  private mirror(x: number, y: number, z: number, w: number, h: number, turn: number, [u0, u1]: [number, number], glass: StandardMaterial, shell: PBRMaterial) {
    const back = MeshBuilder.CreateBox('mirror-shell', { width: w + 0.014, height: h + 0.014, depth: 0.02 }, this.scene);
    back.position.set(x, y, z);
    back.rotation.y = turn;
    back.parent = this.root;
    back.material = shell;
    const face = new Mesh('mirror-face', this.scene);
    const vd = new VertexData();
    vd.positions = [-w / 2, -h / 2, -0.0115, w / 2, -h / 2, -0.0115, w / 2, h / 2, -0.0115, -w / 2, h / 2, -0.0115];
    // A mirror swaps left and right: what is behind on the left stays on the left.
    vd.uvs = [1 - u0, 0, 1 - u1, 0, 1 - u1, 1, 1 - u0, 1];
    vd.indices = [0, 1, 2, 0, 2, 3];
    vd.applyToMesh(face);
    face.parent = back;
    face.material = glass;
    this.faces.push(face);
  }

  /** Once per frame while shown. `every`: refresh the mirrors once in this many frames. */
  tick(every: number) {
    if (this.rear.refreshRate !== every) this.rear.refreshRate = every;
    const m = this.scene.imageProcessingConfiguration.applyByPostProcess ? this.glass.raw : this.glass.final;
    if (this.faces[0]!.material !== m) for (const f of this.faces) f.material = m;
    this.aim(every > 2 ? 90 : 170);
  }

  show(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.root.setEnabled(on);
    for (const w of this.windows) w.setEnabled(!on);
    const targets = this.scene.customRenderTargets;
    const i = targets.indexOf(this.rear);
    if (on && i < 0) targets.push(this.rear);
    else if (!on && i >= 0) targets.splice(i, 1);
  }

  /** `reach`: how far back the mirrors show things, metres. */
  private aim(reach: number) {
    const yaw = this.car.rotation.y;
    const p = this.car.position;
    this.eye.position.set(p.x - Math.sin(yaw) * 2.6, 1.25, p.z - Math.cos(yaw) * 2.6);
    this.eye.rotation.set(0.035, yaw + Math.PI, 0);
    const live: Plane[] = Frustum.GetPlanes(this.eye.getViewMatrix(true).multiply(this.eye.getProjectionMatrix()));
    this.list.length = 0;
    for (const m of this.scene.meshes) {
      if (!m.isEnabled() || !m.isVisible || this.own.has(m) || !m.subMeshes?.length) continue;
      if (m.name !== 'sky' && m.name !== 'ground') {
        const s = m.getBoundingInfo().boundingSphere;
        if (Math.hypot(s.centerWorld.x - p.x, s.centerWorld.z - p.z) - s.radiusWorld > reach) continue;
        if (!m.isInFrustum(live)) continue;
      }
      this.list.push(m);
    }
  }

  gauges(g: Gauges) {
    const kmh = Math.round(g.speed * 3.6);
    const bars = Math.round((Math.min(1, g.rpm / ENGINE.redline) || 0) * 28);
    const key = `${kmh}|${bars}|${g.gear}|${Math.round(g.fuel / 5)}`;
    if (key === this.shown) return;
    this.shown = key;
    const c = this.screen.getContext() as unknown as CanvasRenderingContext2D;
    c.fillStyle = '#05070a';
    c.fillRect(0, 0, 512, 128);
    for (let i = 0; i < 28; i++) {
      const hot = i >= 25;
      c.fillStyle = i < bars ? (hot ? '#ff3b2f' : i > 20 ? '#ffb13d' : '#e9f1f7') : '#1a2129';
      c.fillRect(74 + i * 13, 12, 9, hot ? 22 : 17);
    }
    c.fillStyle = '#f4f8fb';
    c.textAlign = 'center';
    c.font = '700 74px system-ui, sans-serif';
    c.fillText(String(kmh), 256, 106);
    c.font = '600 20px system-ui, sans-serif';
    c.fillStyle = '#8fa3b3';
    c.fillText('km/h', 352, 105);
    c.fillText('GEAR', 112, 62);
    c.fillText('FUEL', 418, 62);
    c.fillStyle = '#ffb13d';
    c.font = '700 44px system-ui, sans-serif';
    c.fillText(g.gear, 112, 106);
    c.fillStyle = '#1a2129';
    c.fillRect(384, 76, 70, 12);
    c.fillStyle = g.fuel < 20 ? '#ff3b2f' : '#57d08a';
    c.fillRect(384, 76, 0.7 * Math.max(0, Math.min(100, g.fuel)), 12);
    this.screen.update();
  }

  dispose() {
    this.show(false);
    this.rear.dispose();
    this.screen.dispose();
    this.eye.dispose();
    this.root.dispose(false, true);
  }
}
