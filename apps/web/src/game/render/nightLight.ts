/**
 * Light after dark. Street lamps and open shops are drawn from above into one small picture around the car (the light
 * field); every surface reads it once per pixel, so hundreds of lamps cost the same as one and reach roads, walls, cars
 * and people alike. The same picture gives wet roads and car bodies their lamp reflections, and the car's own headlamps
 * are worked out in the same place instead of with a real spot light. Visual only.
 */
import { Constants, MaterialPluginBase, PBRMaterial, RawTexture, StandardMaterial, Texture, type AbstractEngine, type Material, type Scene, type SubMesh, type UniformBuffer } from '@babylonjs/core';

export interface Glow {
  x: number;
  z: number;
  /** lamp head: also seen as a reflection; otherwise soft light from a shop front */
  lamp: boolean;
  color: readonly [number, number, number];
}

/** Texels across, and metres covered. */
export const FIELD = { size: 256, span: 384 } as const;
const M = FIELD.span / FIELD.size;
const LAMP_H = 9.1;

/** Light on level ground `r` metres from the foot of a lamp, 1 right below it. */
export const lampLight = (r: number) => (1 / (1 + (r / (LAMP_H * 0.8)) ** 2)) ** 1.7;

/** Paints the lights seen from above: RGB = light on the ground, A = the lamp heads themselves. */
export function paintField(out: Uint8Array, x0: number, z0: number, glows: Iterable<Glow>) {
  const N = FIELD.size;
  const sum = new Float32Array(N * N * 4);
  for (const g of glows) {
    const reach = g.lamp ? 27 : 9;
    const [cx, cz] = [(g.x - x0) / M, (g.z - z0) / M];
    const R = reach / M;
    for (let j = Math.max(1, Math.ceil(cz - R)); j <= Math.min(N - 2, cz + R); j++)
      for (let i = Math.max(1, Math.ceil(cx - R)); i <= Math.min(N - 2, cx + R); i++) {
        const r = Math.hypot(i + 0.5 - cx, j + 0.5 - cz) * M;
        if (r >= reach) continue;
        const v = (g.lamp ? lampLight(r) : 0.55 * (1 - r / reach) ** 2) * (1 - (r / reach) ** 4);
        const k = (j * N + i) * 4;
        for (let c = 0; c < 3; c++) sum[k + c]! += g.color[c]! * v;
        if (g.lamp) sum[k + 3]! += Math.exp(-((r / 1.7) ** 2));
      }
  }
  // 0.75 leaves room where the light of two lamps meets.
  for (let k = 0; k < sum.length; k++) out[k] = Math.min(255, sum[k]! * (k % 4 === 3 ? 255 : 0.75 * 255));
}

const SHADER = `
  uniform sampler2D lampSampler;
  vec3 streetGlow(vec3 p, vec3 n) {
    vec2 uv = (p.xz - lampArea.xy) * lampArea.z;
    vec3 c = texture2D(lampSampler, uv).rgb;
    // Lamps hang at nine metres and shine down: roofs and high floors stay dark.
    return c * (1.0 - smoothstep(5.0, 12.0, p.y)) * (0.55 + 0.45 * n.y) * lampArea.w * 3.4;
  }
  // Two dipped headlamps: a wide pool with a bright middle, cut off above the bonnet; walls and cars ahead catch more than the road.
  vec3 headlamps(vec3 p, vec3 n, float back) {
    vec2 v = p.xz - lampCar.xy;
    float f = dot(v, lampCar.zw);
    if (f < 0.2 || lampBeam.x <= 0.0) return vec3(0.0);
    float s = abs(dot(v, vec2(lampCar.w, -lampCar.z))) / (f + 1.6);
    float spread = 0.45 * (1.0 - smoothstep(0.2, 0.75, s)) + 0.55 * exp(-s * s * 26.0);
    float reach = exp(-f / 24.0) * smoothstep(0.2, 5.0, f);
    float cut = 1.0 - smoothstep(0.55 + f * 0.012, 1.5 + f * 0.035, p.y);
    float face = max(0.5 * n.y, dot(n.xz, -lampCar.zw) * 0.55);
    return vec3(1.0, 0.95, 0.83) * lampBeam.x * spread * reach * (0.06 + 0.94 * cut) * max(face + back, 0.0);
  }
  // Lamp heads seen in anything smooth that looks up: a wet road, a bonnet.
  vec3 lampMirror(vec3 p, vec3 n, vec3 view, float rough) {
    vec3 r = reflect(-view, n);
    if (r.y < 0.02) return vec3(0.0);
    vec2 a = (p.xz - lampArea.xy) * lampArea.z;
    vec2 b = r.xz * ((${LAMP_H} - p.y) / r.y) * lampArea.z;
    // Each grain of the road tilts the mirror a little: together they draw the lamp out into a long streak.
    float grain = fract(sin(dot(floor(p.xz * 28.0), vec2(12.9898, 78.233))) * 43758.5453);
    vec4 c1 = texture2D(lampSampler, a + b * (0.75 + 0.5 * grain));
    vec3 head = c1.rgb * c1.a;
    if (lampBeam.w < 0.5) {
      vec4 c0 = texture2D(lampSampler, a + b * (0.6 + 0.25 * grain));
      vec4 c2 = texture2D(lampSampler, a + b * (1.15 + 0.5 * grain));
      head += (c0.rgb * c0.a + c2.rgb * c2.a) * 0.7;
    }
    float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(view, n), 0.0, 1.0), 4.0);
    return head * fresnel * (1.0 - rough) * (1.0 - rough) * lampArea.w * 14.0;
  }`;

/** What every lit surface needs to know; one object per scene, read when a material is drawn. */
export class LightField {
  readonly texture: RawTexture;
  private readonly px = new Uint8Array(FIELD.size * FIELD.size * 4);
  /** 0 off … 1 dark: strength of lamps and shops */
  street = 0;
  beam = 0;
  /** Low preset: fewer reads for the reflections. */
  plain = false;
  /** Sitting in the car: its own cabin stays dark. */
  inside = false;
  car = { x: 0, z: 0, fx: 0, fz: 1 };
  x0 = 0;
  z0 = 0;
  private readonly queue: Material[] = [];
  private seen = 0;
  /** Loaded models report their materials twice; a second copy of the plugin would not compile. */
  private readonly known = new WeakSet<Material>();

  constructor(private readonly scene: Scene) {
    this.texture = RawTexture.CreateRGBATexture(this.px, FIELD.size, FIELD.size, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    this.texture.wrapU = this.texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    // Before anything is drawn: a shader already being built for a material must not see the plugin arrive halfway.
    scene.onBeforeRenderObservable.add(() => this.adopt());
    scene.onNewMaterialAddedObservable.add((m) => void this.queue.push(m));
  }

  /** Materials made since the last frame join in; runs before every frame. */
  adopt() {
    // The observer hears of a new material one tick late; the length shows most of them in time for their first frame.
    if (this.seen !== this.scene.materials.length) this.queue.push(...this.scene.materials);
    this.seen = this.scene.materials.length;
    for (const m of this.queue.splice(0))
      if (lit(m) && !this.known.has(m)) {
        this.known.add(m);
        new NightLight(m, this);
      }
  }

  /** Is the picture still good around (x, z)? */
  covers(x: number, z: number) {
    return Math.max(Math.abs(x - this.x0 - FIELD.span / 2), Math.abs(z - this.z0 - FIELD.span / 2)) < 24;
  }

  paint(x: number, z: number, glows: Iterable<Glow>) {
    // Whole texels, so the light does not swim when the picture moves.
    this.x0 = Math.round((x - FIELD.span / 2) / M) * M;
    this.z0 = Math.round((z - FIELD.span / 2) / M) * M;
    paintField(this.px, this.x0, this.z0, glows);
    this.texture.update(this.px);
  }
}

/** Plants (`flat`) carry their daylight in their picture, so they also have to be darkened. */
const PLANT = /^(veg|imp-mat)/;
const BOARD = /^(rs-|railing|sign-mat)/;
const RETRO = /^(paint-|kerb-stripe|sign-mat|rs-mat)/;
function lit(m: Material) {
  if (m instanceof PBRMaterial) return true;
  return m instanceof StandardMaterial && (PLANT.test(m.name) || BOARD.test(m.name));
}

class NightLight extends MaterialPluginBase {
  private readonly plant: boolean;
  private readonly retro: number;
  constructor(m: Material, private readonly field: LightField) {
    super(m, 'NightLight', 220, {}, true, true, true);
    // A cloned material gets its own copy through `adopt`, like any other new one.
    this.doNotSerialize = true;
    this.plant = PLANT.test(m.name);
    this.retro = RETRO.test(m.name) ? 0.9 : 0;
  }
  override getClassName() {
    return 'NightLight';
  }
  override getSamplers(samplers: string[]) {
    samplers.push('lampSampler');
  }
  override getUniforms() {
    return { ubo: [{ name: 'lampArea', size: 4, type: 'vec4' }, { name: 'lampCar', size: 4, type: 'vec4' }, { name: 'lampBeam', size: 4, type: 'vec4' }] };
  }
  override bindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: AbstractEngine, subMesh: SubMesh) {
    const f = this.field;
    const cabin = f.inside && subMesh.getMesh().name.startsWith('hero-') ? 0.1 : 1;
    ubo.updateFloat4('lampArea', f.x0, f.z0, 1 / FIELD.span, f.street * cabin);
    ubo.updateFloat4('lampCar', f.car.x, f.car.z, f.car.fx, f.car.fz);
    ubo.updateFloat4('lampBeam', f.beam * cabin * cabin, this.retro, this.plant ? f.street : 0, f.plain ? 1 : 0);
    ubo.setTexture('lampSampler', f.texture);
  }
  override getCustomCode(type: string): Record<string, string> | null {
    if (type !== 'fragment') return null;
    // Asked for while the plugin is still being constructed, so this goes by the material, not by own fields.
    const plant = PLANT.test(this._material.name);
    if (this._material instanceof PBRMaterial)
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: SHADER,
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
          if (lampArea.w + lampBeam.x > 0.0) {
            finalEmissive += surfaceAlbedo * (streetGlow(vPositionW, normalW) + headlamps(vPositionW, normalW, lampBeam.y));
            if (roughness < 0.6 && normalW.y > 0.5) finalEmissive += lampMirror(vPositionW, normalW, viewDirectionW, roughness);
          }`,
      };
    // Standard materials work in screen colours: bring the light to the same scale.
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: SHADER,
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        if (lampArea.w + lampBeam.x > 0.0) {
          vec3 own = ${plant ? 'color.rgb' : 'baseColor.rgb'};
          color.rgb = ${plant ? 'color.rgb * (1.0 - 0.86 * lampBeam.z)' : 'color.rgb'}
            + own * sqrt(streetGlow(vPositionW, vec3(0.0, 0.6, 0.0)) * 0.22 + headlamps(vPositionW, vec3(-lampCar.z, 0.3, -lampCar.w), lampBeam.y) * 0.14) * 0.8;
        }`,
    };
  }
}
