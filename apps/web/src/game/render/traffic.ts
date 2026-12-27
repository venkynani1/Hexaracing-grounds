/**
 * Ambient traffic visuals. Every vehicle is drawn as the model `modelOf(type, id)` names, at the exact size the server
 * collides with, so what you see is what you can hit.
 * Bodies: `bodies.ts` (original, everyday Chennai traffic). The squads' licensed sports car is only used for squads, so
 * a real opponent is never mistaken for traffic. One draw call per model in view (instances); a model is built the
 * first time one comes near. Wheels, steering, brake lights and indicators are worked out from how each vehicle moves.
 */
import { Color3, Material, MaterialPluginBase, Matrix, Mesh, PBRMaterial, RawTexture, StandardMaterial, Texture, Vector4, VertexBuffer, VertexData, type InstancedMesh, type MaterialDefines, type Scene, type UniformBuffer } from '@babylonjs/core';
import { TRAFFIC_MODELS, TRAFFIC_TYPES, TRAFFIC_TYPE_BY_CODE, modelIndex } from '@redline/shared';
import { modelParts, type Part, type Rgb } from './bodies';
import { isPlain, noiseTexture, trackLook } from './weathering';

/**
 * One material for all traffic: each part carries how it responds to light (paint, glass, rubber, lamp…), road dust
 * gathers on the lower body, every vehicle is dirty in its own way, and lamps come on after dark.
 */
class TrafficLook extends MaterialPluginBase {
  night = 0;
  constructor(material: PBRMaterial, private readonly noise: Texture) {
    super(material, 'TrafficLook', 215, { WEARPLAIN: false }, true, true, true);
    trackLook(material.getScene(), this);
  }
  override getClassName() {
    return 'TrafficLook';
  }
  override isReadyForSubMesh() {
    return this.noise.isReady();
  }
  override prepareDefines(defines: MaterialDefines, scene: Scene) {
    defines['WEARPLAIN'] = isPlain(scene);
  }
  override getAttributes(attributes: string[]) {
    attributes.push('partInfo', 'motion', 'tint');
  }
  override getSamplers(samplers: string[]) {
    samplers.push('lookSampler');
  }
  override getUniforms() {
    return { ubo: [{ name: 'lookEye', size: 4, type: 'vec4' }] };
  }
  override bindForSubMesh(ubo: UniformBuffer) {
    const eye = this._material.getScene().activeCamera?.globalPosition;
    ubo.updateFloat4('lookEye', eye?.x ?? 0, eye?.y ?? 0, eye?.z ?? 0, this.night);
    ubo.setTexture('lookSampler', this.noise);
  }
  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: `
          attribute vec4 partInfo; // surface kind, then axle or occupant position (see Part.info)
          attribute vec4 motion;   // distance rolled, steering angle, brake lights, indicator (-1 left, 1 right)
          attribute vec4 tint;     // colour of this vehicle, and a number of its own
          varying float vKind; varying vec3 vBody; varying vec4 vOwn; varying vec2 vLit; varying vec3 vSight; varying vec3 vSeat;
          vec3 partTurn(vec3 v, vec4 info, float rolled, float steer) {
            float a = mod(rolled / info.y, 6.2831853);
            float s = sin(a); float c = cos(a);
            v = vec3(v.x, v.y * c - v.z * s, v.z * c + v.y * s);
            if (info.w != 0.0) { s = sin(steer); c = cos(steer); v = vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s); }
            return v;
          }`,
        CUSTOM_VERTEX_UPDATE_POSITION: `
          bool partWheel = partInfo.y > 0.0 && partInfo.x > 1.5;
          vec3 partAxle = vec3(partInfo.w, partInfo.y, partInfo.z);
          if (partWheel) positionUpdated = partTurn(position - partAxle, partInfo, motion.x, motion.y) + partAxle;`,
        CUSTOM_VERTEX_UPDATE_NORMAL: 'if (partWheel) normalUpdated = partTurn(normal, partInfo, motion.x, motion.y);',
        // Local position + own number: a dirt pattern that travels with the vehicle.
        CUSTOM_VERTEX_MAIN_END: `
          vKind = partInfo.x; vBody = position; vOwn = tint; vLit = motion.zw; vSeat = partInfo.yzw;
          vSight = (vPositionW - lookEye.xyz) * mat3(finalWorld);`,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D lookSampler;
        varying float vKind; varying vec3 vBody; varying vec4 vOwn; varying vec2 vLit; varying vec3 vSight; varying vec3 vSeat;
        float glassBlob(vec3 o, vec3 d, vec3 centre, vec3 size) {
          vec3 p = (o - centre) / size; vec3 q = d / size;
          float b = dot(p, q); float a = dot(q, q);
          return b * b - a * (dot(p, p) - 1.0);
        }
        float seatHash(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233)) + vOwn.w * 41.0) * 43758.5453); }
        // What is seen through a window: a ray into the cabin against simple shapes for people and seats.
        vec3 cabin(vec3 o, vec3 d) {
          vec3 inside = vec3(0.012, 0.015, 0.018);
          if (vSeat.x <= 0.0) return inside;
          vec3 skin = vec3(0.13, 0.065, 0.036); vec3 shirt = mix(vec3(0.3, 0.32, 0.36), vec3(0.26, 0.1, 0.07), vOwn.w);
          if (vSeat.z == 0.0) {
            // Rows of passengers beside the near and the far windows.
            for (int i = 0; i < 2; i++) {
              float side = (i == 0 ? 1.0 : -1.0) * sign(o.x);
              float t = (side * (abs(o.x) - 0.32) - o.x) / (abs(d.x) < 0.001 ? 0.001 : d.x);
              if (t < 0.0) continue;
              vec3 q = o + d * t; float row = floor(q.z / vSeat.y);
              vec2 at = vec2(q.z - (row + 0.5) * vSeat.y, q.y - vSeat.x);
              if (seatHash(vec2(row, side)) < 0.3) continue;
              if (dot(at / vec2(0.11, 0.13), at / vec2(0.11, 0.13)) < 1.0) return at.y > 0.03 ? vec3(0.01) : skin;
              if (at.y < -0.12 && abs(at.x) < 0.2) return mix(shirt, vec3(0.34, 0.24, 0.05), seatHash(vec2(side, row)));
            }
            return inside;
          }
          vec3 head = vec3(vSeat.z, vSeat.x, vSeat.y);
          for (int i = 0; i < 2; i++) {
            if (i == 1) { if (fract(vOwn.w * 7.0) < 0.5) break; head.x = -head.x; }
            if (glassBlob(o, d, head + vec3(0.0, 0.05, -0.02), vec3(0.1, 0.09, 0.11)) > 0.0) return vec3(0.008);
            if (glassBlob(o, d, head, vec3(0.095, 0.13, 0.1)) > 0.0) return skin;
            if (glassBlob(o, d, head - vec3(0.0, 0.42, 0.03), vec3(0.23, 0.28, 0.15)) > 0.0) return shirt;
          }
          for (int i = 0; i < 2; i++) {
            if (glassBlob(o, d, vec3(head.x * (i == 0 ? 1.0 : -1.0), head.y - 0.06, head.z - 0.2), vec3(0.16, 0.12, 0.07)) > 0.0) return vec3(0.045);
          }
          return inside;
        }`,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        {
          int kind = int(vKind + 0.5);
          if (kind == 7) surfaceAlbedo *= vOwn.rgb;
          if (kind == 8) surfaceAlbedo *= mix(vec3(0.4), 0.22 + 0.2 * cos(6.2831853 * (vOwn.w * 5.0 + vec3(0.0, 0.33, 0.67))), 0.75);
          #ifdef WEARPLAIN
          float dirt = 0.5;
          #else
          float dirt = texture2D(lookSampler, vec2(vBody.x + vBody.z, vBody.y * 1.4) * 0.23 + vOwn.w * 9.0).r;
          if (kind == 1) surfaceAlbedo = 0.3 * cabin(vBody, normalize(vSight));
          #endif
          float low = 1.0 - smoothstep(0.25, 1.15, vBody.y);
          surfaceAlbedo = mix(surfaceAlbedo, vec3(0.24, 0.19, 0.13), clamp(low * (0.2 + 0.55 * dirt) + 0.1 * dirt, 0.0, 0.7) * (kind == 1 ? 0.35 : kind == 2 ? 0.2 : 1.0));
        }`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        {
          int kind = int(vKind + 0.5);
          metallicRoughness = kind == 0 || kind == 7 ? vec2(0.15, 0.3) : kind == 1 ? vec2(0.0, 0.06) : kind == 2 || kind == 8 ? vec2(0.0, 0.88) : kind == 5 ? vec2(0.85, 0.38) : vec2(0.0, 0.2);
          metallicRoughness.g = mix(metallicRoughness.g, 0.8, (1.0 - smoothstep(0.2, 0.9, vBody.y)) * 0.5);
        }`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        {
          int kind = int(vKind + 0.5);
          if (kind == 3) finalEmissive += vec3(1.0, 0.9, 0.7) * (0.04 + 5.0 * lookEye.w);
          if (kind == 4) finalEmissive += vec3(1.0, 0.008, 0.004) * (0.04 + 0.45 * lookEye.w + 1.1 * vLit.x);
          if (kind == 9 && vLit.y * vBody.x > 0.0) finalEmissive += (vBody.x > 0.0 ? vec3(3.2, 0.03, 0.02) : vec3(0.05, 0.25, 3.4));
          if (kind == 6 && vLit.y * vBody.x > 0.0) finalEmissive += vec3(1.0, 0.34, 0.01) * 2.6;
        }`,
    };
  }
}

function mergeParts(name: string, parts: Part[], mat: PBRMaterial): Mesh {
  const info: number[] = [];
  for (const p of parts) {
    const n = p.mesh.getTotalVertices();
    const col = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) (col.set([p.color[0], p.color[1], p.color[2], 1], i * 4), info.push(p.kind, ...(p.info ?? [0, 0, 0])));
    p.mesh.setVerticesData(VertexBuffer.ColorKind, col);
    if (!p.mesh.isVerticesDataPresent(VertexBuffer.UVKind)) p.mesh.setVerticesData(VertexBuffer.UVKind, new Float32Array(n * 2));
    p.mesh.bakeCurrentTransformIntoVertices();
  }
  // Merging keeps the vertex order of the list, so the per-part values line up.
  const m = Mesh.MergeMeshes(
    parts.map((p) => p.mesh),
    true,
    true,
  )!;
  m.setVerticesData('partInfo', new Float32Array(info), false, 4);
  m.registerInstancedBuffer('motion', 4);
  m.registerInstancedBuffer('tint', 4);
  m.instancedBuffers['motion'] = new Vector4();
  m.instancedBuffers['tint'] = new Vector4(1, 1, 1, 0);
  m.name = name;
  m.material = mat;
  m.useVertexColors = true;
  m.isPickable = false;
  m.setEnabled(false);
  return m;
}

/** What people buy: mostly white, silver and grey. */
const CAR_COLOURS: Rgb[] = [
  [0.92, 0.92, 0.9], [0.92, 0.92, 0.9], [0.92, 0.92, 0.9], [0.7, 0.71, 0.73], [0.7, 0.71, 0.73], [0.42, 0.43, 0.45], [0.1, 0.1, 0.11],
  [0.55, 0.06, 0.06], [0.12, 0.22, 0.45], [0.45, 0.42, 0.38], [0.3, 0.16, 0.1], [0.62, 0.3, 0.08],
];
const BIKE_COLOURS: Rgb[] = [[0.08, 0.08, 0.08], [0.08, 0.08, 0.08], [0.6, 0.05, 0.05], [0.1, 0.2, 0.5], [0.75, 0.75, 0.78], [0.35, 0.36, 0.38], [0.12, 0.3, 0.3]];
const TRUCK_COLOURS: Rgb[] = [[0.12, 0.25, 0.45], [0.5, 0.12, 0.08], [0.8, 0.8, 0.78], [0.1, 0.32, 0.24], [0.72, 0.45, 0.08]];
const COACH_COLOURS: Rgb[] = [[0.86, 0.86, 0.85], [0.86, 0.86, 0.85], [0.5, 0.52, 0.56], [0.16, 0.2, 0.36]];
/** Hire cars and delivery vans are white. */
const FLEET = new Set(['sedan-taxi', 'van-taxi', 'van-delivery', 'ambulance']);
const AMBULANCE = TRAFFIC_TYPES.ambulance.code;

/** How loud an ambulance's siren is from here, 0–1: the nearest one within 160 m. */
export function sirenLevel(items: readonly TrafficItem[], x: number, z: number): number {
  let near = 160;
  for (const t of items) if (t.type === AMBULANCE) near = Math.min(near, Math.hypot(t.x - x, t.z - z));
  return (1 - near / 160) ** 2;
}

const linear = (v: number) => v ** 2.2;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, k: number) => Math.max(-k, Math.min(k, v));

export interface TrafficItem {
  id: number;
  type: number;
  x: number;
  z: number;
  heading: number;
  /** −1 left, 1 right: indicating */
  turn?: number;
}

/** How one vehicle has been moving: enough to work out its wheels, lights and body lean. */
export class VehicleMotion {
  speed = 0;
  accel = 0;
  rolled = 0;
  steer = 0;
  pitch = 0;
  roll = 0;
  braking = false;
  private x: number;
  private z: number;
  private heading: number;

  constructor(t: TrafficItem, private readonly wheelbase: number, private readonly bike: boolean) {
    this.x = t.x;
    this.z = t.z;
    this.heading = t.heading;
  }

  step(t: TrafficItem, dt: number) {
    if (dt <= 0) return;
    const dist = Math.hypot(t.x - this.x, t.z - this.z);
    const moved = dist < 5; // further: it was moved to another road, not driven
    const v = moved ? dist / dt : this.speed;
    const turn = moved ? wrap(t.heading - this.heading) / dt : 0;
    const before = this.speed;
    this.speed += (v - this.speed) * (1 - Math.exp(-dt * 6));
    this.accel += ((this.speed - before) / dt - this.accel) * (1 - Math.exp(-dt * 5));
    if (moved) this.rolled = (this.rolled + dist) % 1000;
    // On when slowing or held at a stop, off once it pulls away: two thresholds, so the lamps don't flicker.
    if (this.accel < -0.9 || this.speed < 0.25) this.braking = true;
    else if (this.accel > -0.25) this.braking = false;
    const k = 1 - Math.exp(-dt * 4);
    const wheel = this.speed > 0.6 ? Math.atan((this.wheelbase * turn) / this.speed) : this.steer;
    this.steer += (clamp(wheel, 0.6) - this.steer) * k;
    this.pitch += (clamp(-this.accel * 0.006, 0.03) - this.pitch) * k;
    // Motorcycles lean INTO the turn, everything else out of it.
    this.roll += (clamp(turn * this.speed * (this.bike ? -0.09 : 0.006), this.bike ? 0.5 : 0.04) - this.roll) * k;
    this.x = t.x;
    this.z = t.z;
    this.heading = t.heading;
  }
}

interface Entry {
  mesh: InstancedMesh;
  motion: VehicleMotion;
  length: number;
  width: number;
  seen: number;
}

export class TrafficRenderer {
  private readonly models = new Map<string, Mesh>();
  private readonly look: TrafficLook;
  private readonly mat: PBRMaterial;
  private readonly beams: Mesh;
  private readonly beamMat: StandardMaterial;
  private readonly pool = new Map<number, Entry>();
  private readonly ground: Mesh;
  private night = 0;
  /** 0 dry … 1 soaked road: how much water the wheels throw up (0 on the low preset) */
  wet = 0;
  private readonly spray: Mesh;
  private lastAt = 0;
  private frame = 0;

  constructor(private readonly scene: Scene) {
    this.mat = new PBRMaterial('traffic-mat', scene);
    this.mat.albedoColor = new Color3(1, 1, 1);
    // Placeholders: the look plugin sets both per part (they must exist for the metal/roughness workflow to be active).
    this.mat.metallic = 0;
    this.mat.roughness = 0.5;
    this.look = new TrafficLook(this.mat, noiseTexture(scene));
    [this.beams, this.beamMat] = headlightPools(scene);
    this.ground = groundShade(scene);
    this.spray = sprayCloud(scene);
  }

  private model(type: number, id: number): { mesh: Mesh; length: number; width: number } {
    const kind = TRAFFIC_TYPE_BY_CODE[type] ?? 'car';
    const m = TRAFFIC_MODELS[kind][modelIndex(kind, id)]!;
    let mesh = this.models.get(m.key);
    if (!mesh) this.models.set(m.key, (mesh = mergeParts(`traffic-${m.key}`, modelParts(this.scene, m), this.mat)));
    return { mesh, length: m.length, width: m.width };
  }

  /** 0 day … 1 night: head and tail lamps, and their light on the road. `day` is the brightness of the spray. */
  lighting(night: number, day = 1) {
    (this.spray.material as StandardMaterial).emissiveColor.set(0.1 + 0.55 * day, 0.11 + 0.57 * day, 0.13 + 0.6 * day);
    this.look.night = night;
    this.night = night;
    this.beamMat.alpha = Math.min(1, night) * 0.55;
  }

  update(items: readonly TrafficItem[]) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastAt) / 1000);
    this.lastAt = now;
    this.frame++;
    const blink = now % 740 < 400;
    const beams: number[] = [];
    const shade: number[] = [];
    const mist: number[] = [];
    const mistColor: number[] = [];
    for (const t of items) {
      let e = this.pool.get(t.id);
      if (!e) {
        const { mesh, length, width } = this.model(t.type, t.id);
        const inst = mesh.createInstance(`tr${t.id}`);
        inst.isPickable = false;
        inst.instancedBuffers['motion'] = new Vector4();
        inst.instancedBuffers['tint'] = tintOf(mesh.name, t);
        e = { mesh: inst, length, width, motion: new VehicleMotion(t, length * 0.58, t.type === 1), seen: 0 };
        this.pool.set(t.id, e);
      }
      // Out of view for a while: start again from here rather than from where it was last seen.
      if (e.seen !== this.frame - 1) e.motion = new VehicleMotion(t, e.length * 0.58, t.type === 1);
      e.seen = this.frame;
      const m = e.motion;
      m.step(t, dt);
      e.mesh.position.set(t.x, 0, t.z);
      e.mesh.rotation.set(m.pitch, t.heading, m.roll);
      (e.mesh.instancedBuffers['motion'] as Vector4).set(m.rolled, m.steer, m.braking ? 1 : 0, t.type === AMBULANCE ? (now % 360 < 180 ? 1 : -1) : blink ? (t.turn ?? 0) : 0);
      e.mesh.setEnabled(true);
      const sin = Math.sin(t.heading);
      const cos = Math.cos(t.heading);
      const w = e.width * 1.22;
      const l = e.length * 1.08;
      shade.push(cos * w, 0, -sin * w, 0, 0, 1, 0, 0, sin * l, 0, cos * l, 0, t.x, 0.032, t.z, 1);
      const speed = Math.abs(m.speed);
      if (this.wet > 0.2 && speed > 5) {
        // Leans back and grows with speed; the shape breathes a little so it does not look like a board.
        const size = 0.8 + Math.min(1, speed / 22) + 0.12 * Math.sin(now * 0.013 + t.id);
        const back = e.length / 2 + 0.5 + size * 0.45;
        mist.push(cos * w * size, 0, -sin * w * size, 0, -sin * size, size * 1.1, -cos * size, 0, sin, 0, cos, 0, t.x - sin * back, 0.05, t.z - cos * back, 1);
        mistColor.push(1, 1, 1, this.wet * Math.min(1, (speed - 5) / 14));
      }
      if (this.night > 0.3) {
        const reach = e.length / 2;
        Matrix.RotationY(t.heading).setTranslationFromFloats(t.x + Math.sin(t.heading) * reach, 0.05, t.z + Math.cos(t.heading) * reach).asArray().forEach((v) => beams.push(v));
      }
    }
    for (const e of this.pool.values()) if (e.seen !== this.frame) e.mesh.setEnabled(false);
    this.ground.setEnabled(shade.length > 0);
    if (shade.length) this.ground.thinInstanceSetBuffer('matrix', new Float32Array(shade), 16, false);
    this.spray.setEnabled(mist.length > 0);
    if (mist.length) {
      this.spray.thinInstanceSetBuffer('matrix', new Float32Array(mist), 16, false);
      this.spray.thinInstanceSetBuffer('color', new Float32Array(mistColor), 4, false);
    }
    this.beams.setEnabled(beams.length > 0);
    if (beams.length) this.beams.thinInstanceSetBuffer('matrix', new Float32Array(beams), 16, false);
  }

  dispose() {
    for (const e of this.pool.values()) e.mesh.dispose();
    this.pool.clear();
    for (const mesh of this.templateMeshes) mesh.dispose();
    this.beams.dispose(false, true);
    this.ground.dispose(false, true);
    this.spray.dispose(false, true);
  }

  /** Vehicles close enough to throw a shadow inside the shadow map around (x, z). */
  shadowCasters(x: number, z: number, range: number): InstancedMesh[] {
    const near: InstancedMesh[] = [];
    for (const { mesh } of this.pool.values()) if (mesh.isEnabled() && Math.hypot(mesh.position.x - x, mesh.position.z - z) < range) near.push(mesh);
    return near;
  }

  get templateMeshes() {
    return [...this.models.values()];
  }
}

function tintOf(name: string, t: TrafficItem) {
  const own = ((Math.imul(t.id, 0x9e3779b1) >>> 0) % 997) / 997;
  const list = t.type === 1 ? BIKE_COLOURS : t.type === 2 ? COACH_COLOURS : t.type === 3 || t.type === 4 ? TRUCK_COLOURS : CAR_COLOURS;
  const c = FLEET.has(name.replace('traffic-', '')) ? CAR_COLOURS[0]! : list[Math.floor(own * list.length)]!;
  return new Vector4(linear(c[0]), linear(c[1]), linear(c[2]), own);
}

/** The dark under a vehicle, which is what makes its tyres stand on the road: one soft quad each, one draw call in all. */
function groundShade(scene: Scene): Mesh {
  const N = 48;
  const px = new Uint8Array(N * N * 4);
  const soft = (v: number, edge: number) => Math.min(1, Math.max(0, (1 - Math.abs(v)) / edge)) ** 1.4;
  for (let y = 0, i = 3; y < N; y++) for (let x = 0; x < N; x++, i += 4) px[i] = 190 * soft((x + 0.5) / N * 2 - 1, 0.4) * soft((y + 0.5) / N * 2 - 1, 0.16);
  const tex = RawTexture.CreateRGBATexture(px, N, N, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  tex.hasAlpha = true;
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  const mat = new StandardMaterial('traffic-shade', scene);
  mat.disableLighting = true;
  mat.diffuseTexture = tex;
  mat.useAlphaFromDiffuseTexture = true;
  mat.emissiveColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.zOffset = -2;
  mat.backFaceCulling = false;
  const m = new Mesh('traffic-shade', scene);
  const vd = new VertexData();
  vd.positions = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5];
  vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  vd.indices = [0, 2, 1, 0, 3, 2];
  vd.applyToMesh(m);
  m.material = mat;
  m.isPickable = false;
  m.alwaysSelectAsActiveMesh = true;
  m.setEnabled(false);
  return m;
}

/** The light a pair of headlamps throws on the road ahead: one soft additive quad per vehicle, one draw call in all. */
function headlightPools(scene: Scene): [Mesh, StandardMaterial] {
  const W = 32;
  const H = 64;
  const px = new Uint8Array(W * H * 4);
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const along = (y + 0.5) / H;
      const across = Math.abs((x + 0.5) / W - 0.5) * 2;
      const spread = 0.3 + 0.7 * along;
      const v = Math.exp(-((across / spread) ** 2) * 2.6) * Math.min(1, along * 7) * (1 - along) ** 1.6 * (1 - across ** 4);
      px[i++] = 255 * v;
      px[i++] = 232 * v;
      px[i++] = 186 * v;
      px[i++] = 255;
    }
  const tex = RawTexture.CreateRGBATexture(px, W, H, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  const mat = new StandardMaterial('traffic-beam', scene);
  mat.disableLighting = true;
  mat.emissiveTexture = tex;
  mat.alphaMode = 1; // Constants.ALPHA_ADD
  mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
  mat.alpha = 0;
  mat.zOffset = -2;
  mat.backFaceCulling = false;
  const m = new Mesh('traffic-beams', scene);
  const vd = new VertexData();
  vd.positions = [-3, 0, 0, 3, 0, 0, 3, 0, 17, -3, 0, 17];
  vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  vd.indices = [0, 2, 1, 0, 3, 2];
  vd.applyToMesh(m);
  m.material = mat;
  m.isPickable = false;
  m.alwaysSelectAsActiveMesh = true;
  m.setEnabled(false);
  return [m, mat];
}

/** Water thrown up behind a vehicle on a wet road: one soft leaning sheet each, one draw call in all. */
function sprayCloud(scene: Scene): Mesh {
  const N = 48;
  const px = new Uint8Array(N * N * 4).fill(255);
  for (let y = 0, i = 3; y < N; y++)
    for (let x = 0; x < N; x++, i += 4) {
      const across = ((x + 0.5) / N) * 2 - 1;
      const up = (y + 0.5) / N;
      // Two plumes, one from each wheel, meeting in the middle.
      const plume = Math.exp(-(((Math.abs(across) - 0.42) / 0.34) ** 2));
      px[i] = 118 * plume * (1 - up) ** 1.5 * Math.min(1, up * 9) * (1 - across ** 6);
    }
  const tex = RawTexture.CreateRGBATexture(px, N, N, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  tex.hasAlpha = true;
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  const mat = new StandardMaterial('traffic-spray', scene);
  mat.disableLighting = true;
  mat.opacityTexture = tex;
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  const m = new Mesh('traffic-spray', scene);
  const vd = new VertexData();
  vd.positions = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0];
  vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  vd.normals = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
  vd.indices = [0, 1, 2, 0, 2, 3];
  vd.applyToMesh(m);
  m.material = mat;
  m.hasVertexAlpha = true;
  m.isPickable = false;
  m.alwaysSelectAsActiveMesh = true;
  m.setEnabled(false);
  return m;
}
