/**
 * Camera finish for the presets that can afford one extra pass (high, ultra): a slight zoom blur towards the edges at
 * speed, as a real shutter gives, and fine sensor grain. The centre and the player's car stay sharp. Visual only.
 */
import { Effect, PostProcess, Texture, type Camera, type Engine } from '@babylonjs/core';

Effect.ShadersStore['cameraFinishFragmentShader'] = `
  precision highp float;
  varying vec2 vUV;
  uniform sampler2D textureSampler;
  uniform float amount;
  uniform float seed;
  void main() {
    vec2 d = vUV - vec2(0.5, 0.56);
    float edge = smoothstep(0.34, 0.8, length(d * vec2(1.0, 0.85)));
    // The car sits low in the middle of the frame: keep it sharp.
    edge *= smoothstep(0.16, 0.34, max(abs(vUV.x - 0.5), vUV.y - 0.5));
    vec2 stepUV = d * amount * edge / 7.0;
    vec4 c = vec4(0.0);
    for (int i = 0; i < 7; i++) c += texture2D(textureSampler, vUV - stepUV * float(i));
    vec3 rgb = c.rgb / 7.0;
    float grain = fract(sin(dot(gl_FragCoord.xy + seed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    // Grain sits in the mid-tones and shadows, as on a real sensor.
    rgb += grain * 0.028 * (1.0 - 0.6 * dot(rgb, vec3(0.299, 0.587, 0.114)));
    gl_FragColor = vec4(rgb, 1.0);
  }`;

export class CameraFinish {
  private readonly pass: PostProcess;
  private amount = 0;
  constructor(camera: Camera, engine: Engine) {
    this.pass = new PostProcess('cameraFinish', 'cameraFinish', ['amount', 'seed'], null, 1, camera, Texture.BILINEAR_SAMPLINGMODE, engine);
    this.pass.onApply = (e) => {
      e.setFloat('amount', this.amount);
      e.setFloat('seed', (performance.now() * 0.37) % 1000);
    };
  }
  /** `speed` in m/s. */
  set(speed: number, nitro: boolean) {
    this.amount = Math.max(0, Math.min(1, (speed - 14) / 34)) * 0.035 + (nitro ? 0.02 : 0);
  }
  dispose(camera: Camera) {
    this.pass.dispose(camera);
  }
}
