/**
 * Squad cars from the licensed GLB (Khronos "Car Concept", CC-BY 4.0 — see docs/ASSETS.md).
 *
 * The GLB is normalised once into templates: body meshes merged by material (few draw calls), four wheel
 * meshes re-centred on their hubs (so they can spin and steer), front aligned to +Z, ground at y = 0.
 *  - your own car: the hero LOD, its own materials, animated steering, spinning wheels, body roll/pitch,
 *    brake lights, headlights, nitro flame, tyre smoke.
 *  - other squads: instances of LOD1 (near) / LOD2 (far); one draw call per template mesh for ALL cars,
 *    paint colour per car through an instanced colour buffer.
 * Visual only — positions come from the server/prediction exactly as before.
 */
import {
  Color3,
  Color4,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  StandardMaterial,
  TransformNode,
  Vector3,
  type AbstractMesh,
  type AssetContainer,
  type InstancedMesh,
  type Material,
  type Scene,
} from '@babylonjs/core';

import { Spring } from './suspension';
import { WHEEL_LOCK } from './cockpit';

export type WheelKey = 'FL' | 'FR' | 'RL' | 'RR';
const WHEELS: [WheelKey, RegExp][] = [
  ['FL', /WheelFrontL/],
  ['FR', /WheelFrontR/],
  ['RL', /WheelRearL/],
  ['RR', /WheelRearR/],
];
const STEERING_WHEEL = /InteriorSteering(Wheel|Emblem|Handle)/;

export interface CarTemplate {
  body: Mesh[];
  wheels: Record<WheelKey, { meshes: Mesh[]; center: Vector3 }>;
  paint: Mesh[];
  brake: Mesh[];
  /** the steering wheel, standing upright about its hub (detailed model only) */
  steering: { meshes: Mesh[]; center: Vector3 } | null;
  radius: number;
  length: number;
  width: number;
}

const ancestorWheel = (m: AbstractMesh): WheelKey | null => {
  for (let n: TransformNode | AbstractMesh | null = m; n; n = n.parent as TransformNode | null) for (const [k, re] of WHEELS) if (re.test(n.name)) return k;
  return null;
};

/** The brake calliper is bolted to the hub: it steers with the wheel but does not go round with it. */
const isCalliper = (m: Mesh) => m.material?.name === 'Brake';

/**
 * How far a wheel was turned when it was modelled, radians: a wheel that points straight ahead is as narrow as it can be.
 * The source car has its front wheels steered, and rolling them about the car's axle made them wobble.
 */
export function modelledSteer(points: readonly { x: number; z: number }[]): number {
  const width = (a: number) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of points) {
      const x = p.x * c - p.z * s;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    return hi - lo;
  };
  let best = 0;
  for (const step of [0.05, 0.005, 0.0005]) {
    const from = best;
    for (let i = -14; i <= 14; i++) if (width(from + i * step) < width(best)) best = from + i * step;
  }
  return best;
}

/** Angle of the front wheels, radians. At speed the tyres reach their limit after a few degrees, so that is all a driver turns them. */
export function wheelAngle(steer: number, speed: number): number {
  return steer * Math.min(0.55, 0.05 + Math.atan((2.7 * 9) / Math.max(1, speed * speed)));
}

/** Normalise a loaded car container into merged, re-centred templates (disabled; used as instance sources). */
export function buildCarTemplate(container: AssetContainer, scene: Scene, tag: string): CarTemplate {
  container.addAllToScene();
  const root = container.meshes[0]!;
  root.computeWorldMatrix(true);
  const geo = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
  for (const m of geo) m.computeWorldMatrix(true);
  const centerOf = (re: RegExp) => {
    const ms = geo.filter((m) => re.test(m.name));
    if (!ms.length) return null;
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = min.scale(-1);
    for (const m of ms) {
      const b = m.getBoundingInfo().boundingBox;
      min = Vector3.Minimize(min, b.minimumWorld);
      max = Vector3.Maximize(max, b.maximumWorld);
    }
    return min.add(max).scale(0.5);
  };
  // Front = headlights side. Rotate so the car faces +Z (our heading 0 = north).
  const head = centerOf(/Headlights/) ?? new Vector3(0, 0, 1);
  const tail = centerOf(/Taillights$/) ?? new Vector3(0, 0, -1);
  const yaw = Math.atan2(head.x - tail.x, head.z - tail.z);

  // Bake every mesh into car space.
  const groups = new Map<string, Mesh[]>();
  for (const m of geo) {
    const wk = ancestorWheel(m) ?? (STEERING_WHEEL.test(m.name) ? 'steering' : 'body');
    m.setParent(null);
    m.bakeCurrentTransformIntoVertices();
    m.rotation.set(0, -yaw, 0);
    m.bakeCurrentTransformIntoVertices();
    if (m.isVerticesDataPresent('tangent')) m.removeVerticesData('tangent');
    const key = `${wk}|${m.material?.uniqueId ?? 'none'}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(m);
  }
  root.dispose(false, false);
  // Ground offset + centre on the wheelbase.
  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = min.scale(-1);
  for (const ms of groups.values())
    for (const m of ms) {
      m.refreshBoundingInfo();
      const b = m.getBoundingInfo().boundingBox;
      min = Vector3.Minimize(min, b.minimumWorld);
      max = Vector3.Maximize(max, b.maximumWorld);
    }
  const shift = new Vector3(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2);

  const merged = new Map<string, Mesh>();
  for (const [key, ms] of groups) {
    for (const m of ms) (m.position.copyFrom(shift), m.bakeCurrentTransformIntoVertices());
    let mesh: Mesh | null = ms[0]!;
    if (ms.length > 1) {
      try {
        mesh = Mesh.MergeMeshes(ms, true, true, undefined, false, false);
      } catch {
        mesh = null;
      }
      if (!mesh) {
        // Incompatible attribute sets — keep them separate rather than fail.
        ms.forEach((m, i) => merged.set(`${key}#${i}`, m));
        continue;
      }
    }
    mesh.name = `${tag}:${key}`;
    merged.set(key, mesh);
  }

  const tpl: CarTemplate = {
    body: [],
    wheels: { FL: { meshes: [], center: Vector3.Zero() }, FR: { meshes: [], center: Vector3.Zero() }, RL: { meshes: [], center: Vector3.Zero() }, RR: { meshes: [], center: Vector3.Zero() } },
    paint: [],
    brake: [],
    steering: null,
    radius: 0.34,
    length: max.z - min.z,
    width: max.x - min.x,
  };
  for (const [key, mesh] of merged) {
    const wk = key.split('|')[0] as WheelKey | 'body' | 'steering';
    mesh.isPickable = false;
    mesh.setEnabled(false);
    mesh.alwaysSelectAsActiveMesh = false;
    const mat = mesh.material;
    if (mat && /^Paint/.test(mat.name)) tpl.paint.push(mesh);
    if (mat && /Brakelight/.test(mat.name)) tpl.brake.push(mesh);
    if (wk === 'body') tpl.body.push(mesh);
    else if (wk === 'steering') (tpl.steering ??= { meshes: [], center: Vector3.Zero() }).meshes.push(mesh);
    else tpl.wheels[wk].meshes.push(mesh);
  }
  // Re-centre wheels on their hubs.
  for (const k of ['FL', 'FR', 'RL', 'RR'] as WheelKey[]) {
    const w = tpl.wheels[k];
    if (!w.meshes.length) continue;
    let wmin = new Vector3(Infinity, Infinity, Infinity);
    let wmax = wmin.scale(-1);
    for (const m of w.meshes) {
      m.refreshBoundingInfo();
      const b = m.getBoundingInfo().boundingBox;
      wmin = Vector3.Minimize(wmin, b.minimumWorld);
      wmax = Vector3.Maximize(wmax, b.maximumWorld);
    }
    w.center = wmin.add(wmax).scale(0.5);
    tpl.radius = (wmax.y - wmin.y) / 2;
    const tread = w.meshes.filter((m) => /^Tire/.test(m.material?.name ?? ''));
    const rim: { x: number; z: number }[] = [];
    for (const m of tread) {
      const p = m.getVerticesData('position')!;
      for (let i = 0; i < p.length; i += 3) rim.push({ x: p[i]!, z: p[i + 2]! });
    }
    const straight = k[0] === 'F' && rim.length ? -modelledSteer(rim) : 0;
    for (const m of w.meshes) {
      m.position.copyFrom(w.center.scale(-1));
      m.bakeCurrentTransformIntoVertices();
      m.rotation.y = straight;
      m.bakeCurrentTransformIntoVertices();
    }
  }
  if (tpl.steering) {
    let lo = new Vector3(Infinity, Infinity, Infinity);
    let hi = lo.scale(-1);
    for (const m of tpl.steering.meshes) {
      m.refreshBoundingInfo();
      const b = m.getBoundingInfo().boundingBox;
      lo = Vector3.Minimize(lo, b.minimumWorld);
      hi = Vector3.Maximize(hi, b.maximumWorld);
    }
    tpl.steering.center = lo.add(hi).scale(0.5).add(RIM);
    for (const m of tpl.steering.meshes) {
      m.position.copyFrom(tpl.steering.center.scale(-1));
      m.bakeCurrentTransformIntoVertices();
      m.rotation.x = -COLUMN;
      m.bakeCurrentTransformIntoVertices();
    }
  }
  // Paint: neutral base so per-car colour (instance buffer / material) defines it.
  for (const m of tpl.paint) {
    const pm = m.material as PBRMaterial;
    pm.albedoColor = new Color3(1, 1, 1);
  }
  void scene;
  return tpl;
}

/* ------------------------------------------------------------------------------------------------------- */

export interface CarPose {
  x: number;
  z: number;
  heading: number;
  braking?: boolean;
  ghost?: boolean;
  label?: string;
  /** −1…1 steering (own car) */
  steer?: number;
  /** m/s forward */
  speed?: number;
  nitro?: boolean;
  /** lateral slip (m/s) for tyre smoke */
  slip?: number;
  /** for the dashboard (own car) */
  rpm?: number;
  gear?: string;
  fuel?: number;
}

/** Contact shadow texture (soft ellipse), shared. */
let shadowTex: DynamicTexture | null = null;
let shadowMat: StandardMaterial | null = null;
export function contactShadow(scene: Scene, w: number, l: number): Mesh {
  if (!shadowTex || shadowTex.getScene() !== scene || !shadowMat) {
    shadowTex = new DynamicTexture('contact-shadow', { width: 128, height: 128 }, scene, true);
    const ctx = shadowTex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.85)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    shadowTex.update();
    shadowTex.hasAlpha = true;
    const m = (shadowMat = new StandardMaterial('contact-mat', scene));
    m.diffuseTexture = shadowTex;
    m.useAlphaFromDiffuseTexture = true;
    m.disableLighting = true;
    m.emissiveColor = Color3.Black();
    m.zOffset = -2;
    m.backFaceCulling = false;
  }
  const p = MeshBuilder.CreateGround('contact', { width: w * 1.25, height: l * 1.12 }, scene);
  p.material = shadowMat;
  p.position.y = 0.03;
  p.isPickable = false;
  return p;
}

/** The model's steering wheel, measured: its column leans back 20 degrees, and it was modelled part-way through a turn. */
const COLUMN = 0.349;
const WHEEL_REST = 0.19;
/** from the middle of all its parts to the middle of the rim */
const RIM = new Vector3(0, 0, -0.108);

/** Your own car: the hero LOD, animated. */
export class HeroCar {
  readonly root: TransformNode;
  readonly body: TransformNode;
  private readonly wheelSteer: Partial<Record<WheelKey, TransformNode>> = {};
  private readonly wheelSpin: Partial<Record<WheelKey, TransformNode>> = {};
  private steering: TransformNode | null = null;
  private hands = 0;
  private readonly brakeMats: PBRMaterial[] = [];
  private lastX = 0;
  private lastZ = 0;
  private lastSpeed = 0;
  // About 1.4 Hz with a third of critical damping: a firm road car that still settles after a stop or a bump.
  private readonly roll = new Spring(9, 0.42);
  private readonly pitch = new Spring(8.5, 0.38);
  private readonly heave = new Spring(11, 0.3);
  private accel = 0;
  private yawRate = 0;
  private lastHeading = NaN;
  private bumped = 0;
  private spin = 0;
  private ghost = false;
  readonly exhaust: TransformNode;
  readonly rearWheels: TransformNode[] = [];

  constructor(scene: Scene, readonly tpl: CarTemplate, color: Color3) {
    this.root = new TransformNode('hero', scene);
    this.body = new TransformNode('hero-body', scene);
    this.body.parent = this.root;
    const paintMat = new Map<Material, PBRMaterial>();
    for (const t of tpl.body) {
      const m = t.clone(`hero-${t.name}`, this.body, true, false)!;
      m.setEnabled(true);
      m.isPickable = false;
      this.recolor(m, color, paintMat);
    }
    for (const k of ['FL', 'FR', 'RL', 'RR'] as WheelKey[]) {
      const w = tpl.wheels[k];
      const steer = new TransformNode(`hero-steer-${k}`, scene);
      steer.parent = this.root;
      steer.position.copyFrom(w.center);
      const spin = new TransformNode(`hero-spin-${k}`, scene);
      spin.parent = steer;
      for (const t of w.meshes) {
        const m = t.clone(`hero-${t.name}`, isCalliper(t) ? steer : spin, true, false)!;
        m.setEnabled(true);
        m.isPickable = false;
      }
      this.wheelSteer[k] = steer;
      this.wheelSpin[k] = spin;
      if (k[0] === 'R') this.rearWheels.push(steer);
    }
    if (tpl.steering) {
      const hub = new TransformNode('hero-steering', scene);
      hub.parent = this.body;
      hub.position.copyFrom(tpl.steering.center);
      hub.rotation.x = COLUMN;
      this.steering = new TransformNode('hero-steering-turn', scene);
      this.steering.parent = hub;
      for (const t of tpl.steering.meshes) {
        const m = t.clone(`hero-${t.name}`, this.steering, true, false)!;
        m.setEnabled(true);
        m.isPickable = false;
      }
    }
    this.fitRearTrim(scene);
    const sh = contactShadow(scene, tpl.width, tpl.length);
    sh.parent = this.root;
    this.exhaust = new TransformNode('hero-exhaust', scene);
    this.exhaust.parent = this.root;
    this.exhaust.position.set(0, 0.35, -tpl.length / 2 - 0.1);
    for (const m of this.root.getChildMeshes()) {
      const mat = m.material;
      if (mat instanceof PBRMaterial && /Brakelight/.test(mat.name) && !this.brakeMats.includes(mat)) {
        const own = mat.clone(`hero-brake`);
        m.material = own;
        this.brakeMats.push(own);
      }
    }
  }

  // Attach the rear details to the sprung body so they move with suspension pitch and roll.
  private fitRearTrim(scene: Scene) {
    const z = -this.tpl.length / 2;
    const carbon = new PBRMaterial('rear-carbon', scene);
    carbon.albedoColor.set(0.028, 0.033, 0.048);
    carbon.metallic = 0.48;
    carbon.roughness = 0.3;
    const pieces: Mesh[] = [];
    const part = (x: number, y: number, dz: number, width: number, height: number, depth: number, tilt = 0) => {
      const m = MeshBuilder.CreateBox('trim', {width, height, depth}, scene);
      m.position.set(x, y, z + dz);
      m.rotation.x = tilt;
      pieces.push(m);
    };
    // Wing, uprights, centre panel, plate surround and diffuser.
    part(0, 1.19, 0.14, 1.97, 0.042, 0.24, 0.12);
    part(0, 0.84, 0.046, 0.87, 0.095, 0.069, 0.26);
    part(0, 0.58, -0.004, 0.56, 0.152, 0.044);
    part(0, 0.29, 0.04, 1.58, 0.104, 0.133);
    for (const side of [-1, 1]) {
      part(side * 0.48, 1.055, 0.19, 0.047, 0.26, 0.115, -0.32);
      part(side * 0.981, 1.19, 0.14, 0.021, 0.101, 0.273, 0.12);
      for (let i = 0; i < 3; ++i) part(side * (0.14 + 0.20 * i), 0.218, 0.05, 0.025, 0.15, 0.21, 0.26);
    }
    const trim = Mesh.MergeMeshes(pieces, true, true)!;
    trim.material = carbon;
    trim.parent = this.body;
    trim.isPickable = false;
    const tag = new DynamicTexture('redline-tag', {width: 512, height: 128}, scene, true);
    const c = tag.getContext() as unknown as CanvasRenderingContext2D;
    c.fillStyle = '#eff4fc';
    c.fillRect(0, 0, 512, 128);
    c.fillStyle = '#1258ad';
    c.fillRect(0, 0, 55, 128);
    c.fillStyle = '#10141a';
    c.font = 'bold 83px sans-serif';
    c.fillText('TN  REDLINE', 68, 95, 427);
    tag.update();
    const ink = new StandardMaterial('plate-ink', scene);
    ink.zOffset = -2;
    ink.diffuseTexture = tag;
    ink.emissiveTexture = tag;
    ink.emissiveColor.set(0.42, 0.45, 0.51);
    ink.specularColor = Color3.Black();
    const plate = MeshBuilder.CreatePlane('plate', {width: 0.511, height: 0.118}, scene);
    plate.position.set(0, 0.58, z - 0.044);
    plate.parent = this.body;
    plate.material = ink;
    plate.isPickable = false;
    const led = MeshBuilder.CreateBox('tail-strip', {width: 0.84, height: 0.022, depth: 0.024}, scene);
    led.parent = this.body;
    led.position.set(0, 0.852, z - 0.008);
    const red = new PBRMaterial('tail-led', scene);
    red.emissiveColor.set(1, 0.008, 0.003);
    red.albedoColor.set(0.12, 0.001, 0.001);
    led.material = red;
    this.brakeMats.push(red);
    led.isPickable = false;
    this.body.onDisposeObservable.addOnce(() => {
      ink.dispose(false, true);
      carbon.dispose();
      red.dispose();
    });
  }

  private recolor(m: Mesh, color: Color3, cache: Map<Material, PBRMaterial>) {
    const mat = m.material;
    if (!(mat instanceof PBRMaterial) || !/^Paint/.test(mat.name)) return;
    let own = cache.get(mat);
    if (!own) {
      own = mat.clone(`hero-${mat.name}`);
      // "Paint 1" = main body colour; "Paint 2" = darker accent panels.
      own.albedoColor = /Paint 2/.test(mat.name) ? color.scale(0.18) : color;
      own.metallic = 0.43;
      own.roughness = 0.23;
      own.clearCoat.isEnabled = true;
      own.clearCoat.intensity = 1;
      own.clearCoat.roughness = 0.04;
      cache.set(mat, own);
    }
    m.material = own;
  }

  setGhost(g: boolean) {
    if (g === this.ghost) return;
    this.ghost = g;
    for (const m of this.root.getChildMeshes()) m.visibility = g ? 0.4 : 1;
  }

  set(p: CarPose, dt: number) {
    this.setGhost(!!p.ghost);
    const dist = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
    this.lastX = p.x;
    this.lastZ = p.z;
    this.root.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.heading;
    const v = p.speed ?? (dt > 0 ? dist / dt : 0);
    if (dist < 5) this.spin += (Math.sign(v) || 1) * (dist / this.tpl.radius);
    // Hands need a moment to turn the wheel, even when a key is pressed at once.
    this.hands += ((p.steer ?? 0) - this.hands) * (1 - Math.exp(-dt * 9));
    for (const k of ['FL', 'FR', 'RL', 'RR'] as WheelKey[]) {
      this.wheelSpin[k]!.rotation.x = this.spin;
      if (k[0] === 'F') this.wheelSteer[k]!.rotation.y = wheelAngle(this.hands, Math.abs(v));
    }
    if (this.steering) {
      this.steering.rotation.z = WHEEL_REST - this.hands * WHEEL_LOCK;
    }
    // Weight transfer on springs: nose dives under braking, squats under power, body leans out of the corner.
    if (dt > 0) {
      if (Number.isNaN(this.lastHeading)) (this.lastHeading = p.heading), (this.lastSpeed = v);
      let dh = p.heading - this.lastHeading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      this.lastHeading = p.heading;
      const smooth = 1 - Math.exp(-dt * 14); // the 20 Hz physics steps must not reach the springs as jerks
      this.accel += ((v - this.lastSpeed) / dt - this.accel) * smooth;
      this.yawRate += (dh / dt - this.yawRate) * smooth;
      this.lastSpeed = v;
      const lim = (x: number, m: number) => Math.max(-m, Math.min(m, x));
      this.body.rotation.x = this.pitch.step(lim(-this.accel * 0.0036, 0.045), dt);
      this.body.rotation.z = this.roll.step(lim(this.yawRate * v * 0.0055, 0.06), dt);
      // Constant fine movement from the road surface, growing with speed.
      const texture = Math.min(1, Math.abs(v) / 30) * 0.004 * (Math.sin(this.spin * 0.83) + Math.sin(this.spin * 0.31 + 1.3));
      this.body.position.y = lim(this.heave.step(texture, dt), 0.07);
    }
    for (const m of this.brakeMats) m.emissiveIntensity = p.braking ? 10 : 1.8;
  }

  get lean() {
    return { pitch: this.body.rotation.x, roll: this.body.rotation.z };
  }

  /** Speed breaker or pothole under the car: one upward kick per bump, harder the faster you hit it. */
  hitBump(strength: number, speed: number) {
    if (strength > 0 && this.bumped === 0) {
      this.heave.kick(Math.min(0.9, speed * 0.045) * strength);
      this.pitch.kick(-Math.min(0.35, speed * 0.018) * strength);
    }
    this.bumped = strength;
  }

  dispose() {
    this.root.dispose(false, false);
  }
}

/** Shared instance sources for other squads' cars (LOD1 near, LOD2 far). */
export class CarFleet {
  private readonly cars = new Map<string | number, FleetCar>();
  private brakeOnTemplates: Mesh[] = [];
  constructor(
    private readonly scene: Scene,
    private readonly lod1: CarTemplate | null,
    private readonly lod2: CarTemplate | null,
  ) {
    for (const t of [lod1, lod2]) {
      if (!t) continue;
      for (const m of t.paint) m.registerInstancedBuffer('color', 4), (m.instancedBuffers.color = new Color4(1, 1, 1, 1));
    }
    // Lit brake-light variant for LOD1 (toggled per car).
    if (lod1)
      this.brakeOnTemplates = lod1.brake.map((b) => {
        const c = b.clone(`${b.name}-on`, null, true, false)!;
        const mat = (b.material as PBRMaterial).clone('brake-on');
        mat.emissiveColor = new Color3(1, 0.05, 0.03);
        mat.emissiveIntensity = 5;
        c.material = mat;
        c.setEnabled(false);
        return c;
      });
  }

  /** Distance (m) under which the detailed LOD is used. */
  lod1Distance = 70;

  get size() {
    return this.cars.size;
  }

  update(list: (CarPose & { id: string | number; color: Color3 })[], cam: Vector3, dt: number, now: number) {
    const seen = new Set<string | number>();
    for (const c of list) {
      seen.add(c.id);
      let car = this.cars.get(c.id);
      if (!car) this.cars.set(c.id, (car = new FleetCar(this.scene, this.lod1, this.lod2, this.brakeOnTemplates, c.color)));
      car.lod1Distance = this.lod1Distance;
      car.set(c, cam, dt, now);
      if (c.label) car.setLabel(c.label);
    }
    for (const [id, car] of this.cars) if (!seen.has(id)) (car.dispose(), this.cars.delete(id));
  }

  /** Near (LOD1) car meshes — shadow casters. */
  shadowCasters(): AbstractMesh[] {
    const out: AbstractMesh[] = [];
    for (const c of this.cars.values()) out.push(...c.casters());
    return out;
  }

  dispose() {
    for (const c of this.cars.values()) c.dispose();
    this.cars.clear();
  }
}

class FleetCar {
  readonly root: TransformNode;
  private readonly lods: { node: TransformNode; spin: TransformNode[]; steer: TransformNode[]; brakeOff: InstancedMesh[]; brakeOn: InstancedMesh[] }[] = [];
  private lodIdx = -1;
  private lastX = NaN;
  private lastZ = 0;
  private lastH = 0;
  private spin = 0;
  private label: Mesh | null = null;
  private labelText = '';
  private readonly radius: number;
  lod1Distance = 70;

  constructor(scene: Scene, lod1: CarTemplate | null, lod2: CarTemplate | null, brakeOnTpl: Mesh[], color: Color3) {
    this.root = new TransformNode('car', scene);
    this.radius = (lod1 ?? lod2)?.radius ?? 0.34;
    for (const tpl of [lod1, lod2]) {
      const node = new TransformNode('lod', scene);
      node.parent = this.root;
      const entry = { node, spin: [] as TransformNode[], steer: [] as TransformNode[], brakeOff: [] as InstancedMesh[], brakeOn: [] as InstancedMesh[] };
      if (tpl) {
        for (const t of tpl.body) {
          const inst = t.createInstance(`${t.name}-i`);
          inst.parent = node;
          inst.isPickable = false;
          if (tpl.paint.includes(t)) inst.instancedBuffers.color = new Color4(color.r, color.g, color.b, 1);
          if (tpl.brake.includes(t)) entry.brakeOff.push(inst);
        }
        if (tpl === lod1)
          for (const t of brakeOnTpl) {
            const inst = t.createInstance(`${t.name}-i`);
            inst.parent = node;
            inst.setEnabled(false);
            entry.brakeOn.push(inst);
          }
        for (const k of ['FL', 'FR', 'RL', 'RR'] as WheelKey[]) {
          const w = tpl.wheels[k];
          const steer = new TransformNode('w', scene);
          steer.parent = node;
          steer.position.copyFrom(w.center);
          const spin = new TransformNode('ws', scene);
          spin.parent = steer;
          for (const t of w.meshes) {
            const inst = t.createInstance(`${t.name}-i`);
            inst.parent = isCalliper(t) ? steer : spin;
            inst.isPickable = false;
          }
          entry.spin.push(spin);
          if (k[0] === 'F') entry.steer.push(steer);
        }
        const sh = contactShadow(scene, tpl.width, tpl.length);
        sh.parent = node;
      }
      node.setEnabled(false);
      this.lods.push(entry);
    }
  }

  casters(): AbstractMesh[] {
    return this.lodIdx === 0 ? this.lods[0]!.node.getChildMeshes().filter((m) => m.name !== 'contact') : [];
  }

  set(p: CarPose, cam: Vector3, dt: number, now: number) {
    if (Number.isNaN(this.lastX)) (this.lastX = p.x), (this.lastZ = p.z), (this.lastH = p.heading);
    const dist = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
    let dh = p.heading - this.lastH;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    this.lastX = p.x;
    this.lastZ = p.z;
    this.lastH = p.heading;
    this.root.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.heading;
    const d = Math.hypot(cam.x - p.x, cam.z - p.z);
    const want = d < this.lod1Distance ? 0 : 1;
    if (want !== this.lodIdx) {
      this.lods.forEach((l, i) => l.node.setEnabled(i === want));
      this.lodIdx = want;
    }
    // Ghost-out (anti-ramming): blink so it reads as non-solid.
    this.root.setEnabled(!p.ghost || Math.floor(now / 160) % 2 === 0);
    if (dist < 5) this.spin += dist / this.radius;
    // Steering estimated from yaw rate (bicycle model, 2.6 m wheelbase).
    const steer = dist > 0.01 ? Math.max(-0.5, Math.min(0.5, Math.atan((dh * 2.6) / dist))) : 0;
    const l = this.lods[this.lodIdx]!;
    for (const s of l.spin) s.rotation.x = this.spin;
    for (const s of l.steer) s.rotation.y = steer;
    for (const b of l.brakeOff) b.setEnabled(!p.braking);
    for (const b of l.brakeOn) b.setEnabled(!!p.braking);
    if (this.label) this.label.setEnabled(d < 160);
    void dt;
  }

  /** Squad name above the car (SPEC 2.3: squads can see each other's names). */
  setLabel(text: string) {
    if (text === this.labelText) return;
    this.labelText = text;
    this.label?.dispose(false, true);
    this.label = null;
    const scene = this.root.getScene();
    const tex = new DynamicTexture('lbl', { width: 512, height: 96 }, scene, false);
    tex.hasAlpha = true;
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 512, 96);
    ctx.fillStyle = 'rgba(8,10,14,0.72)';
    const w = Math.min(500, 40 + text.slice(0, 18).length * 26);
    ctx.beginPath();
    ctx.roundRect?.(256 - w / 2, 16, w, 64, 32);
    ctx.fill();
    ctx.font = '600 44px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(text.slice(0, 18), 256, 63);
    tex.update();
    const mat = new StandardMaterial('lblm', scene);
    mat.diffuseTexture = tex;
    mat.emissiveColor = new Color3(1, 1, 1);
    mat.disableLighting = true;
    mat.useAlphaFromDiffuseTexture = true;
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    const plane = MeshBuilder.CreatePlane('lblp', { width: 3.2, height: 0.6 }, scene);
    plane.material = mat;
    plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
    plane.position.y = 2.1;
    plane.parent = this.root;
    plane.isPickable = false;
    this.label = plane;
  }

  dispose() {
    this.label?.dispose(false, true);
    this.root.dispose(false, false);
  }
}
