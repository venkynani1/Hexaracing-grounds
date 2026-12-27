/**
 * Surface wear for the PBR world materials: stains, dust, chipped paint, rain streaks, grime where walls meet the
 * ground, and puddles in the monsoon. World-space, so no two metres of road, kerb or wall look alike even though the
 * photo textures tile. Costs two or three reads of one small noise texture and no extra draw calls. Visual only.
 */
import { Color3, MaterialPluginBase, RawTexture, Texture, type MaterialDefines, type PBRMaterial, type Scene, type UniformBuffer } from '@babylonjs/core';

export interface Wear {
  /** Large soft light/dark variation (0–1). */
  macro?: number;
  /** Dust settled on the surface (0–1). */
  dust?: number;
  dustColor?: Color3;
  /** Painted surface worn through to what is underneath (0–1). */
  chip?: number;
  under?: Color3;
  /** Walls: dirt splashed up from the ground and rain streaks below ledges (0–1). */
  grime?: number;
  /** Rain collects in puddles instead of wetting the surface evenly. */
  puddles?: boolean;
}

const SIZE = 256;

/** Tileable value noise, `cells` cells across the texture. */
function layer(cells: number, seed: number) {
  const lattice = new Float32Array(cells * cells);
  let s = seed;
  for (let i = 0; i < lattice.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    lattice[i] = s / 0xffffffff;
  }
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (px: number, py: number) => {
    const x = (px / SIZE) * cells;
    const y = (py / SIZE) * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const at = (i: number, j: number) => lattice[(j % cells) * cells + (i % cells)]!;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
}

/** R, G: independent soft noise · B: fine grain · A: unused (255). */
export function wearNoise(): Uint8Array {
  const fbm = (base: number, seed: number) => {
    const o = [layer(base, seed), layer(base * 2, seed + 1), layer(base * 4, seed + 2), layer(base * 8, seed + 3)];
    return (x: number, y: number) => o[0]!(x, y) * 0.46 + o[1]!(x, y) * 0.27 + o[2]!(x, y) * 0.17 + o[3]!(x, y) * 0.1;
  };
  const r = fbm(4, 11);
  const g = fbm(6, 97);
  const b = fbm(24, 211);
  const out = new Uint8Array(SIZE * SIZE * 4);
  // Averaged octaves bunch around 0.5: stretch them so the thresholds in the shader have something to bite on.
  const stretch = (v: number) => Math.round(255 * Math.max(0, Math.min(1, (v - 0.5) * 1.9 + 0.5)));
  for (let y = 0, i = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      out[i++] = stretch(r(x, y));
      out[i++] = stretch(g(x, y));
      out[i++] = stretch(b(x, y));
      out[i++] = 255;
    }
  return out;
}

const textures = new WeakMap<Scene, Texture>();
export function noiseTexture(scene: Scene) {
  let t = textures.get(scene);
  if (!t) {
    t = RawTexture.CreateRGBATexture(wearNoise(), SIZE, SIZE, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
    t.anisotropicFilteringLevel = 4;
    textures.set(scene, t);
  }
  return t;
}

/** Surfaces of this scene keep their colour, wetness and dirt lines but skip the noise reads (low preset). */
const plain = new WeakMap<Scene, boolean>();
const looks = new WeakMap<Scene, MaterialPluginBase[]>();
export const isPlain = (scene: Scene) => plain.get(scene) === true;
export function trackLook(scene: Scene, p: MaterialPluginBase) {
  (looks.get(scene) ?? looks.set(scene, []).get(scene)!).push(p);
}
export function setPlainSurfaces(scene: Scene, on: boolean) {
  if (isPlain(scene) === on) return;
  plain.set(scene, on);
  for (const p of looks.get(scene) ?? []) p.markAllDefinesAsDirty();
}

export class WeatheringPlugin extends MaterialPluginBase {
  /** 0 dry … 1 soaked. */
  wet = 0;
  /** Rings from falling drops, 0–1. */
  static rings = 0;
  private readonly noise: Texture;

  constructor(material: PBRMaterial, private readonly wear: Wear) {
    super(material, 'Weathering', 210, { WEARPLAIN: false }, true, true, true);
    this.noise = noiseTexture(material.getScene());
    trackLook(material.getScene(), this);
  }

  override getClassName() {
    return 'WeatheringPlugin';
  }

  override isReadyForSubMesh() {
    return this.noise.isReady();
  }

  override prepareDefines(defines: MaterialDefines, scene: Scene) {
    defines['WEARPLAIN'] = isPlain(scene);
  }

  override getSamplers(samplers: string[]) {
    samplers.push('wearSampler');
  }

  override getUniforms() {
    return {
      ubo: [
        { name: 'wearAmount', size: 4, type: 'vec4' },
        { name: 'wearDust', size: 4, type: 'vec4' },
        { name: 'wearUnder', size: 4, type: 'vec4' },
        { name: 'wearRain', size: 4, type: 'vec4' },
      ],
    };
  }

  override bindForSubMesh(ubo: UniformBuffer) {
    const w = this.wear;
    const dust = w.dustColor ?? DUST;
    const under = w.under ?? ASPHALT;
    ubo.updateFloat4('wearAmount', w.macro ?? 0, (w.dust ?? 0) * (1 - this.wet), w.chip ?? 0, w.grime ?? 0);
    ubo.updateFloat4('wearDust', dust.r, dust.g, dust.b, this.wet);
    ubo.updateFloat4('wearUnder', under.r, under.g, under.b, w.puddles ? 1 : 0);
    ubo.updateFloat4('wearRain', w.puddles ? WeatheringPlugin.rings : 0, (performance.now() / 1000) % 600, 0, 0);
    ubo.setTexture('wearSampler', this.noise);
  }

  override getCustomCode(shaderType: string) {
    if (shaderType !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D wearSampler;
        vec2 rings(vec2 at, float t) {
          // One drop per 32 cm tile, each on its own beat; the ring runs outwards and fades.
          vec2 cell = floor(at); vec2 q = fract(at) - 0.5;
          float n = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
          float age = fract(t * 1.3 + n); q += (vec2(n, fract(n * 91.7)) - 0.5) * 0.4;
          float r = length(q); float w = r - age * 0.45;
          return q / max(r, 0.01) * sin(w * 60.0) * exp(-w * w * 900.0) * (1.0 - age);
        }
        vec3 wearBig; vec3 wearMid; float wearPuddle;`,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
        #ifdef WEARPLAIN
        wearBig = vec3(0.5); wearMid = vec3(0.5); wearPuddle = 0.0;
        #else
        // Walls use (along the wall, height); ground uses (east, north).
        bool wearWall = abs(vNormalW.y) < 0.5;
        vec2 wearUV = wearWall ? vec2(vPositionW.x + vPositionW.z, vPositionW.y) : vPositionW.xz;
        wearBig = texture2D(wearSampler, wearUV * 0.0137).rgb;
        wearMid = texture2D(wearSampler, wearUV * 0.171 + 0.37).rgb;
        wearPuddle = wearUnder.w * wearDust.w * smoothstep(0.52, 0.62, wearBig.g * 0.62 + wearMid.r * 0.38);
        #endif`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        #ifndef WEARPLAIN
        if (wearRain.x > 0.0 && wearPuddle > 0.1) {
          float near = 1.0 - smoothstep(6.0, 26.0, length(vEyePosition.xyz - vPositionW));
          vec2 r = rings(vPositionW.xz * 3.1, wearRain.y) + rings(vPositionW.zx * 4.3 + 7.7, wearRain.y * 1.13);
          normalW = normalize(mix(normalW, vec3(0.0, 1.0, 0.0), wearPuddle * 0.8) + vec3(r.x, 0.0, r.y) * 0.16 * near * wearPuddle * wearRain.x);
        }
        #endif`,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        {
          float stain = wearBig.r * 0.6 + wearMid.g * 0.4;
          surfaceAlbedo *= 1.0 + (stain - 0.5) * 1.5 * wearAmount.x;
          float chip = smoothstep(1.02 - wearAmount.z, 1.12 - wearAmount.z, wearMid.b * 0.55 + wearMid.r * 0.3 + wearBig.g * 0.25);
          surfaceAlbedo = mix(surfaceAlbedo, wearUnder.rgb, chip * step(0.001, wearAmount.z));
          float settled = smoothstep(0.42, 0.95, wearBig.g * 0.55 + wearMid.r * 0.45);
          surfaceAlbedo = mix(surfaceAlbedo, wearDust.rgb, settled * wearAmount.y);
          if (abs(vNormalW.y) < 0.5 && wearAmount.w > 0.0) {
            #ifdef WEARPLAIN
            float streak = 0.5;
            #else
            float streak = texture2D(wearSampler, vec2((vPositionW.x + vPositionW.z) * 0.31, vPositionW.y * 0.018)).r;
            #endif
            float splash = exp(-max(vPositionW.y, 0.0) * 0.75) * (0.55 + 0.45 * wearMid.r);
            surfaceAlbedo *= 1.0 - wearAmount.w * (0.42 * smoothstep(0.5, 0.95, streak) + 0.5 * splash);
          }
          surfaceAlbedo *= 1.0 - 0.42 * wearDust.w * (1.0 - 0.35 * wearPuddle);
        }`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        {
          float polished = (wearBig.r - 0.5) * 0.16 * wearAmount.x;
          float dry = clamp(metallicRoughness.g - polished, 0.05, 1.0);
          float damp = mix(dry, 0.2 + 0.22 * wearMid.g, 0.9);
          metallicRoughness.g = mix(dry, mix(damp, 0.05, wearPuddle), wearDust.w);
        }`,
    };
  }
}

const DUST = new Color3(0.33, 0.26, 0.18);
const ASPHALT = new Color3(0.09, 0.09, 0.092);

export function weather(material: PBRMaterial, wear: Wear) {
  return new WeatheringPlugin(material, wear);
}
