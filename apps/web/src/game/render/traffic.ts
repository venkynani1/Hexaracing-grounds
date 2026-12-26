/**
 * Ambient traffic visuals. Footprints match the shared traffic sim exactly (TRAFFIC_TYPES length/width) so
 * what you see is what you can hit.
 * Bodies: `bodies.ts` (original, everyday Chennai traffic). The squads' licensed sports car is only used for squads, so
 * a real opponent is never mistaken for traffic. One draw call per variant for all vehicles (instances).
 */
import { Color3, MaterialPluginBase, Mesh, PBRMaterial, VertexBuffer, type InstancedMesh, type MaterialDefines, type Scene, type Texture, type UniformBuffer } from '@babylonjs/core';
import { autoParts, busParts, carParts, lorryParts, motorcycleParts, type CarStyle, type Part, type Rgb } from './bodies';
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
    attributes.push('partKind');
  }
  override getSamplers(samplers: string[]) {
    samplers.push('lookSampler');
  }
  override getUniforms() {
    return { ubo: [{ name: 'lookNight', size: 1, type: 'float' }] };
  }
  override bindForSubMesh(ubo: UniformBuffer) {
    ubo.updateFloat('lookNight', this.night);
    ubo.setTexture('lookSampler', this.noise);
  }
  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'attribute float partKind; varying float vKind; varying vec3 vBody; varying float vOwn;',
        // Local position + paint colour: a dirt pattern that travels with the vehicle.
        CUSTOM_VERTEX_MAIN_END: 'vKind = partKind; vBody = position; vOwn = color.r * 3.1 + color.b * 1.7;',
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: 'uniform sampler2D lookSampler; varying float vKind; varying vec3 vBody; varying float vOwn;',
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        {
          #ifdef WEARPLAIN
          float dirt = 0.5;
          #else
          float dirt = texture2D(lookSampler, vec2(vBody.x + vBody.z, vBody.y * 1.4) * 0.23 + vOwn).r;
          #endif
          float low = 1.0 - smoothstep(0.25, 1.15, vBody.y);
          surfaceAlbedo = mix(surfaceAlbedo, vec3(0.24, 0.19, 0.13), clamp(low * (0.2 + 0.55 * dirt) + 0.1 * dirt, 0.0, 0.7) * (abs(vKind - 1.0) < 0.5 ? 0.35 : 1.0));
        }`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        {
          int kind = int(vKind + 0.5);
          metallicRoughness = kind == 0 ? vec2(0.15, 0.3) : kind == 1 ? vec2(0.0, 0.06) : kind == 2 ? vec2(0.0, 0.88) : kind == 5 ? vec2(0.85, 0.38) : vec2(0.0, 0.2);
          metallicRoughness.g = mix(metallicRoughness.g, 0.8, (1.0 - smoothstep(0.2, 0.9, vBody.y)) * 0.5);
        }`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        {
          int kind = int(vKind + 0.5);
          if (kind == 3) finalEmissive += vec3(1.0, 0.9, 0.7) * (0.04 + 5.0 * lookNight);
          if (kind == 4) finalEmissive += vec3(1.0, 0.03, 0.015) * (0.04 + 1.6 * lookNight);
        }`,
    };
  }
}

function mergeParts(name: string, parts: Part[], mat: PBRMaterial): Mesh {
  const kinds: number[] = [];
  for (const p of parts) {
    const n = p.mesh.getTotalVertices();
    const col = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) (col.set([p.color[0], p.color[1], p.color[2], 1], i * 4), kinds.push(p.kind));
    p.mesh.setVerticesData(VertexBuffer.ColorKind, col);
    if (!p.mesh.isVerticesDataPresent(VertexBuffer.UVKind)) p.mesh.setVerticesData(VertexBuffer.UVKind, new Float32Array(n * 2));
    p.mesh.bakeCurrentTransformIntoVertices();
  }
  // Merging keeps the vertex order of the list, so the per-part kinds line up.
  const m = Mesh.MergeMeshes(
    parts.map((p) => p.mesh),
    true,
    true,
  )!;
  m.setVerticesData('partKind', new Float32Array(kinds), false, 1);
  m.name = name;
  m.material = mat;
  m.useVertexColors = true;
  m.isPickable = false;
  m.setEnabled(false);
  return m;
}

const CAR_COLOURS: Rgb[] = [
  [0.92, 0.92, 0.9],
  [0.92, 0.92, 0.9],
  [0.7, 0.71, 0.73],
  [0.7, 0.71, 0.73],
  [0.1, 0.1, 0.11],
  [0.55, 0.06, 0.06],
  [0.12, 0.22, 0.45],
  [0.45, 0.42, 0.38],
];
const SHIRTS: Rgb[] = [
  [0.55, 0.62, 0.7],
  [0.62, 0.2, 0.16],
  [0.8, 0.78, 0.7],
  [0.18, 0.3, 0.24],
];
const BIKE_COLOURS: Rgb[] = [
  [0.75, 0.75, 0.78],
  [0.08, 0.08, 0.08],
  [0.6, 0.05, 0.05],
  [0.1, 0.2, 0.5],
];

export class TrafficRenderer {
  /** Per traffic type, a few colour variants (vertex colours baked — one draw call per variant). */
  private readonly variants: Mesh[][];
  private readonly look: TrafficLook;
  private readonly pool = new Map<number, InstancedMesh>();
  constructor(
    scene: Scene,
  ) {
    const mat = new PBRMaterial('traffic-mat', scene);
    mat.albedoColor = new Color3(1, 1, 1);
    // Placeholders: the look plugin sets both per part (they must exist for the metal/roughness workflow to be active).
    mat.metallic = 0;
    mat.roughness = 0.5;
    this.look = new TrafficLook(mat, noiseTexture(scene));
    const lin = (c: Rgb): Rgb => [c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2];
    const styles: CarStyle[] = ['carrier', 'hatch', 'sedan', 'hatch', 'sedan', 'hatch', 'carrier', 'sedan'];
    this.variants = [
      CAR_COLOURS.map((c, i) => mergeParts('traffic-car', carParts(scene, styles[i]!, lin(c)), mat)),
      BIKE_COLOURS.map((c, i) => mergeParts('traffic-bike', motorcycleParts(scene, lin(c), lin(SHIRTS[i]!)), mat)),
      [mergeParts('traffic-bus', busParts(scene), mat)],
      [mergeParts('traffic-truck', lorryParts(scene), mat)],
      [mergeParts('traffic-auto', autoParts(scene), mat)],
    ];
  }

  /** 0 day … 1 night: head and tail lamps. */
  lighting(night: number) {
    this.look.night = night;
  }

  private readonly motion = new Map<number, { x: number; z: number; h: number; v: number; pitch: number; roll: number }>();
  private lastAt = 0;

  update(items: { id: number; type: number; x: number; z: number; heading: number }[]) {
    const seen = new Set<number>();
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastAt) / 1000);
    this.lastAt = now;
    for (const t of items) {
      seen.add(t.id);
      let inst = this.pool.get(t.id);
      if (!inst) {
        const vs = this.variants[t.type] ?? this.variants[0]!;
        inst = vs[t.id % vs.length]!.createInstance(`tr${t.id}`);
        inst.isPickable = false;
        this.pool.set(t.id, inst);
      }
      inst.position.set(t.x, 0, t.z);
      inst.rotation.y = t.heading;
      this.settle(t, inst, dt);
      inst.setEnabled(true);
    }
    for (const [id, inst] of this.pool) if (!seen.has(id)) (inst.setEnabled(false), this.motion.delete(id));
  }

  /** Vehicles nod under braking and lean in turns; motorcycles lean INTO the turn, everything else out of it. */
  private settle(t: { id: number; type: number; x: number; z: number; heading: number }, inst: InstancedMesh, dt: number) {
    let m = this.motion.get(t.id);
    if (!m || dt <= 0) {
      if (!m) this.motion.set(t.id, (m = { x: t.x, z: t.z, h: t.heading, v: 0, pitch: 0, roll: 0 }));
      return;
    }
    const dist = Math.hypot(t.x - m.x, t.z - m.z);
    const v = dist < 5 ? dist / dt : m.v;
    const turn = Math.atan2(Math.sin(t.heading - m.h), Math.cos(t.heading - m.h)) / dt;
    const lim = (x: number, k: number) => Math.max(-k, Math.min(k, x));
    const bike = t.type === 1;
    const k = 1 - Math.exp(-dt * 4);
    m.v += (v - m.v) * (1 - Math.exp(-dt * 6));
    m.pitch += (lim((m.v - v) * 0.02, 0.03) - m.pitch) * k;
    m.roll += (lim(turn * m.v * (bike ? -0.09 : 0.006), bike ? 0.5 : 0.04) - m.roll) * k;
    m.x = t.x;
    m.z = t.z;
    m.h = t.heading;
    inst.rotation.x = m.pitch;
    inst.rotation.z = m.roll;
  }

  dispose() {
    for (const vehicle of this.pool.values()) vehicle.dispose();
    this.pool.clear();
    for (const mesh of this.templateMeshes) mesh.dispose();
  }

  /** Vehicles close enough to throw a shadow inside the shadow map around (x, z). */
  shadowCasters(x: number, z: number, range: number): InstancedMesh[] {
    const near: InstancedMesh[] = [];
    for (const v of this.pool.values()) if (v.isEnabled() && Math.hypot(v.position.x - x, v.position.z - z) < range) near.push(v);
    return near;
  }

  get templateMeshes() {
    return this.variants.flat();
  }
}
