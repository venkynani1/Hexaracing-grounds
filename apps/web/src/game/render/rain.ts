/**
 * Falling rain and its splashes. Every drop's path is worked out on the graphics chip from the time and the camera, so a
 * thousand drops cost one draw call and no work per frame here. Visual only.
 */
import { Color3, Constants, Mesh, ShaderMaterial, Vector3, Vector4, VertexData, Effect, type Scene } from '@babylonjs/core';

const BOX = { x: 26, y: 14, z: 26 };

Effect.ShadersStore['rainVertexShader'] = `
  precision highp float;
  attribute vec3 position; // where in the box this drop starts, 0–1
  attribute vec2 uv;       // corner of its quad
  attribute vec2 uv2;      // own number, and 1 for a splash
  uniform mat4 viewProjection;
  uniform vec3 eye; uniform vec3 fall; uniform float time; uniform float strength; uniform float road;
  varying vec2 vAt; varying float vA; varying float vSplash; varying vec3 vPos;
  void main() {
    vec3 box = vec3(${BOX.x}.0, ${BOX.y}.0, ${BOX.z}.0);
    vec3 p; float a = step(uv2.x, strength);
    if (uv2.y > 0.5) {
      // A splash: a new place each time, opening and fading within a fifth of a second.
      float t = time * 4.6 + uv2.x * 37.0; float turn = floor(t); float age = t - turn;
      vec2 at = fract(position.xz + turn * vec2(0.6180, 0.3819));
      p.xz = eye.xz + mod(at * box.xz * 1.3 - eye.xz, box.xz * 1.3) - box.xz * 0.65; p.y = road;
      vec3 side = normalize(vec3(eye.z - p.z, 0.0, p.x - eye.x));
      float size = 0.035 + 0.1 * age;
      p += side * uv.x * size + vec3(0.0, (uv.y + 1.0) * size * 0.7, 0.0);
      a *= (1.0 - age) * 0.5;
    } else {
      float quick = 0.85 + 0.3 * uv2.x;
      p = position * box + fall * time * quick;
      p = eye + mod(p - eye, box) - box * 0.5;
      vec3 along = normalize(fall); vec3 view = p - eye;
      vec3 side = normalize(cross(along, view));
      float d = length(view);
      // A streak is as long as a drop falls in 1/50 s; it never gets thinner than the screen can show.
      p += along * uv.y * length(fall) * 0.017 + side * uv.x * max(0.006, d * 0.0013);
      a *= smoothstep(0.6, 2.2, d) * (1.0 - smoothstep(box.x * 0.3, box.x * 0.5, d)) * (0.4 + 0.6 * fract(uv2.x * 53.0));
      if (p.y < road) a = 0.0;
    }
    vAt = uv; vA = a; vSplash = uv2.y; vPos = p;
    gl_Position = viewProjection * vec4(p, 1.0);
  }`;
Effect.ShadersStore['rainFragmentShader'] = `
  precision highp float;
  varying vec2 vAt; varying float vA; varying float vSplash; varying vec3 vPos;
  uniform vec3 light; uniform vec4 car; uniform float beam;
  void main() {
    float shape = vSplash > 0.5
      ? (1.0 - smoothstep(0.75, 1.0, length(vAt))) * smoothstep(0.35, 0.8, length(vAt)) * step(-0.95, vAt.y)
      : (1.0 - vAt.x * vAt.x) * (1.0 - vAt.y * vAt.y);
    // Drops in the headlamps shine.
    vec2 v = vPos.xz - car.xy; float f = dot(v, car.zw);
    float s = abs(dot(v, vec2(car.w, -car.z))) / (max(f, 0.0) + 1.6);
    float lit = beam * step(0.0, f) * (1.0 - smoothstep(0.1, 0.7, s)) * exp(-f / 16.0) * (1.0 - smoothstep(1.0, 3.0, vPos.y));
    gl_FragColor = vec4((light + vec3(1.0, 0.95, 0.85) * lit) * shape * vA, 1.0);
  }`;

export class Rain {
  private readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private readonly fall = new Vector3(0, -9, 0);
  private time = 0;

  constructor(scene: Scene, drops: number) {
    const [pos, uv, own, idx] = [[] as number[], [] as number[], [] as number[], [] as number[]];
    const splashes = Math.round(drops * 0.3);
    let s = 7;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 0x100000000;
    for (let i = 0; i < drops + splashes; i++) {
      const at = [rnd(), rnd(), rnd()];
      const n = rnd();
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) (pos.push(...at), uv.push(x!, y!), own.push(n, i < drops ? 0 : 1));
      const k = i * 4;
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const vd = new VertexData();
    (vd.positions = pos), (vd.uvs = uv), (vd.uvs2 = own), (vd.indices = idx);
    this.mesh = new Mesh('rain', scene);
    vd.applyToMesh(this.mesh);
    this.mat = new ShaderMaterial('rain', scene, 'rain', {
      attributes: ['position', 'uv', 'uv2'],
      uniforms: ['viewProjection', 'eye', 'fall', 'time', 'strength', 'road', 'light', 'car', 'beam'],
      needAlphaBlending: true,
    });
    this.mat.alphaMode = Constants.ALPHA_ADD;
    this.mat.backFaceCulling = false;
    this.mat.disableDepthWrite = true;
    this.mesh.material = this.mat;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.setEnabled(false);
  }

  /** `strength` 0–1, `bright` 0 dark … 1 day, `car` and `beam` as in the light field. */
  update(dt: number, eye: Vector3, strength: number, wind: readonly [number, number], bright: number, car: { x: number; z: number; fx: number; fz: number }, beam: number) {
    this.mesh.setEnabled(strength > 0.01);
    if (strength <= 0.01) return;
    // Wrapped at a number of seconds no one will notice: large times lose precision on phones.
    this.time = (this.time + dt) % 600;
    this.fall.set(wind[0], -9.5, wind[1]);
    const m = this.mat;
    m.setVector3('eye', eye);
    m.setVector3('fall', this.fall);
    m.setFloat('time', this.time);
    m.setFloat('strength', strength);
    m.setFloat('road', 0.03);
    m.setColor3('light', Color3.Lerp(new Color3(0.17, 0.18, 0.21), new Color3(0.42, 0.46, 0.5), bright));
    m.setVector4('car', new Vector4(car.x, car.z, car.fx, car.fz));
    m.setFloat('beam', beam * 1.6);
  }

  dispose() {
    this.mesh.dispose(false, true);
  }
}
