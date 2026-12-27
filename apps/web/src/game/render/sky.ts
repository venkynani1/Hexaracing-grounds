/**
 * The sky over the photographed clouds: sunset colours towards the sun, a night with stars and the city's glow on the
 * horizon, and a moving monsoon overcast. Works inside the sky dome's own material. Visual only.
 */
import { MaterialPluginBase, type StandardMaterial, type Texture, type UniformBuffer } from '@babylonjs/core';
import type { Daylight } from './daylight';

export class SkyLook extends MaterialPluginBase {
  private state = { night: 0, rain: 0, sunset: 0 };
  private fog: readonly number[] = [0.72, 0.76, 0.8];
  private sun: readonly number[] = [0, -1, 0];
  constructor(m: StandardMaterial, private readonly noise: Texture) {
    super(m, 'SkyLook', 205, {}, true, true, true);
  }
  override getClassName() {
    return 'SkyLook';
  }
  override isReadyForSubMesh() {
    return this.noise.isReady();
  }
  set(night: number, rain: number, l: Daylight) {
    this.state = { night, rain, sunset: l.sunset };
    this.fog = l.fog;
    this.sun = l.sun;
  }
  override getSamplers(samplers: string[]) {
    samplers.push('skyNoise');
  }
  override getUniforms() {
    return { ubo: ['skyState', 'skyFog', 'skySun', 'skyEye'].map((name) => ({ name, size: 4, type: 'vec4' })) };
  }
  override bindForSubMesh(ubo: UniformBuffer) {
    const eye = this._material.getScene().activeCamera?.globalPosition;
    ubo.updateFloat4('skyState', this.state.night, this.state.rain, this.state.sunset, (performance.now() / 1000) % 4000);
    ubo.updateFloat4('skyFog', this.fog[0]!, this.fog[1]!, this.fog[2]!, 0);
    ubo.updateFloat4('skySun', -this.sun[0]!, -this.sun[1]!, -this.sun[2]!, 0);
    ubo.updateFloat4('skyEye', eye?.x ?? 0, eye?.y ?? 0, eye?.z ?? 0, 0);
    ubo.setTexture('skyNoise', this.noise);
  }
  override getCustomCode(type: string): Record<string, string> | null {
    if (type !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D skyNoise;
        float skyHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`,
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        {
          vec3 dir = normalize(vPositionW - skyEye.xyz);
          float h = max(dir.y, 0.0);
          float night = skyState.x; float rain = skyState.y;
          vec3 photo = color.rgb;
          float cloud = dot(photo, vec3(0.3, 0.5, 0.2));
          float toSun = max(dot(normalize(dir.xz + 0.0001), normalize(skySun.xz)), 0.0);
          // Low sun: orange near it, rose on the far clouds, and the blue above goes deep.
          vec3 dusk = mix(photo * vec3(0.62, 0.56, 0.72), vec3(1.0, 0.5, 0.24) * (0.45 + 0.6 * cloud), exp(-h * 3.4) * (0.35 + 0.65 * toSun * toSun));
          dusk += vec3(0.55, 0.24, 0.06) * exp(-h * 9.0) * pow(toSun, 6.0);
          vec3 sky = mix(photo, dusk, skyState.z);
          // Night: deep blue, faint clouds, stars between them and the city's glow low down.
          vec3 dark = mix(vec3(0.16, 0.165, 0.2), vec3(0.035, 0.055, 0.12), smoothstep(0.0, 0.5, h)) + cloud * vec3(0.05, 0.055, 0.07);
          vec3 grid = dir * 150.0; vec3 cell = floor(grid);
          float star = skyHash(cell);
          float spot = 1.0 - smoothstep(0.05, 0.42, length(fract(grid) - 0.5));
          dark += spot * step(0.988, star) * (0.35 + 0.65 * fract(star * 7919.0)) * smoothstep(0.08, 0.4, h) * (1.0 - smoothstep(0.45, 0.75, cloud)) * 0.8;
          sky = mix(sky, dark, night);
          if (rain > 0.0) {
            vec2 at = dir.xz / (h + 0.22);
            float a = texture2D(skyNoise, at * 0.045 + skyState.w * vec2(0.0021, 0.0013)).r;
            float b = texture2D(skyNoise, at * 0.13 + skyState.w * vec2(0.0038, 0.0017)).g;
            float thick = a * 0.65 + b * 0.35;
            vec3 grey = mix(vec3(0.34, 0.37, 0.41), vec3(0.62, 0.65, 0.68), thick) * mix(1.0, 0.24, night) + night * vec3(0.03, 0.022, 0.012);
            sky = mix(sky, grey, rain);
          }
          // Haze: the lowest sky is the colour the distance fades into.
          color.rgb = mix(sky, skyFog.rgb, exp(-h * mix(11.0, 5.0, rain)) * mix(mix(0.75, 0.55, skyState.z), 1.0, max(rain, night)));
        }`,
    };
  }
}
