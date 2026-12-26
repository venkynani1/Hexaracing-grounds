/**
 * Car and street sound, synthesised in the browser (no recordings, nothing to download or license).
 *  - engine: firing-order harmonics that follow rpm through six gears, brighter and louder under load, with a cut on shifts
 *  - tyres: road roar with speed, squeal with sideways slip, hiss on a wet road
 *  - air: wind with speed squared, nitro jet
 *  - street: an ambulance's siren when one is near, low city rumble, rain, and the occasional two-tone horn somewhere in the traffic
 * Everything is driven by what the car is actually doing. Sound never affects the game.
 */
import { ENGINE, engineRpm, type VehicleState } from '@redline/shared';

export interface DriveSound {
  /** m/s, always positive */
  speed: number;
  /** 0–1 */
  throttle: number;
  /** sideways m/s */
  slip: number;
  nitro: boolean;
  rain: boolean;
  /** engine speed and gear change straight from the car's own gearbox */
  rpm: number;
  shifting: boolean;
  /** 0–1: how close an ambulance is */
  siren: number;
}
export const silentDrive = (): DriveSound => ({ speed: 0, throttle: 0, slip: 0, nitro: false, rain: false, rpm: ENGINE.idle, shifting: false, siren: 0 });

/** The part of the sound that comes from the gearbox. */
export const gearboxSound = (s: VehicleState, forward: number, throttle: number) => ({
  rpm: engineRpm(forward, s.gear ?? 1, throttle),
  shifting: (s.shift ?? 0) > 0,
});

export class DriveAudio {
  private readonly ctx = new AudioContext();
  private readonly out: GainNode;
  private readonly osc: OscillatorNode[] = [];
  private readonly engineTone: BiquadFilterNode;
  private readonly engineGain: GainNode;
  private readonly road: { f: BiquadFilterNode; g: GainNode };
  private readonly wind: { f: BiquadFilterNode; g: GainNode };
  private readonly squeal: { f: BiquadFilterNode; g: GainNode };
  private readonly wet: { f: BiquadFilterNode; g: GainNode };
  private readonly rain: { f: BiquadFilterNode; g: GainNode };
  private readonly jet: { f: BiquadFilterNode; g: GainNode };
  private readonly siren: { o: OscillatorNode; g: GainNode };
  private readonly noise: AudioBuffer;
  private rpm: number = ENGINE.idle;
  private hornAt: number;

  constructor() {
    const c = this.ctx;
    void c.resume();
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.ratio.value = 6;
    this.out = c.createGain();
    this.out.gain.value = 0;
    this.out.connect(limiter).connect(c.destination);

    // Two seconds of white noise feeds every broadband layer.
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // Harmonics of half the crank speed for a V6-like exhaust: strong 3rd and 6th orders, uneven ones for roughness.
    const orders = [0, 0.16, 0.2, 0.12, 0.3, 0.1, 1, 0.12, 0.2, 0.36, 0.1, 0.08, 0.5, 0.06, 0.08, 0.16, 0.05, 0.05, 0.2, 0.03, 0.03, 0.06, 0.02, 0.02, 0.07];
    const wave = c.createPeriodicWave(new Float32Array(orders.length), Float32Array.from(orders));
    const grit = c.createWaveShaper();
    grit.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 2.2 + 0.18) * 0.8);
    this.engineTone = this.filter('lowpass', 300, 0.8);
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0;
    for (const cents of [-5, 6]) {
      const o = c.createOscillator();
      o.setPeriodicWave(wave);
      o.detune.value = cents;
      o.connect(grit);
      o.start();
      this.osc.push(o);
    }
    grit.connect(this.engineTone).connect(this.engineGain).connect(this.out);

    this.road = this.layer('lowpass', 180, 0.4);
    this.wind = this.layer('bandpass', 500, 0.5);
    this.squeal = this.layer('bandpass', 950, 9);
    this.wet = this.layer('highpass', 2600, 0.3);
    this.rain = this.layer('bandpass', 5200, 0.35);
    this.jet = this.layer('bandpass', 1500, 0.8);
    // A wailing siren, muffled a little as if from down the road.
    const wail = c.createOscillator();
    wail.type = 'square';
    const wailGain = c.createGain();
    wailGain.gain.value = 0;
    wail.connect(this.filter('lowpass', 1500, 0.6)).connect(wailGain).connect(this.out);
    wail.start();
    this.siren = { o: wail, g: wailGain };
    const city = this.layer('lowpass', 130, 0.3);
    city.g.gain.value = 0.09;
    this.hornAt = c.currentTime + 3;
  }

  private filter(type: BiquadFilterType, hz: number, q: number) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    return f;
  }

  private layer(type: BiquadFilterType, hz: number, q: number) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const f = this.filter(type, hz, q);
    const g = this.ctx.createGain();
    g.gain.value = 0;
    s.connect(f).connect(g).connect(this.out);
    s.start(0, Math.random() * 2);
    return { f, g };
  }

  /** Call about 20 times a second. */
  update(d: DriveSound, active: boolean, dt: number) {
    const t = this.ctx.currentTime;
    const to = (p: AudioParam, v: number, tau = 0.06) => p.setTargetAtTime(v, t, tau);
    to(this.out.gain, active ? 0.5 : 0, 0.12);
    // The flywheel has inertia: revs chase the gearbox instead of jumping.
    this.rpm += (d.rpm - this.rpm) * (1 - Math.exp(-dt * 9));
    const load = d.shifting ? 0.05 : d.throttle;
    const rev = this.rpm / ENGINE.redline;
    for (const o of this.osc) to(o.frequency, this.rpm / 120, 0.03);
    to(this.engineTone.frequency, 160 + rev * 900 + load * (500 + rev * 1900), 0.05);
    to(this.engineGain.gain, 0.09 + rev * 0.1 + load * 0.17, 0.05);

    const v = d.speed;
    to(this.road.g.gain, Math.min(0.5, v * 0.013));
    to(this.road.f.frequency, 110 + v * 9);
    to(this.wind.g.gain, Math.min(0.3, v * v * 0.00016));
    to(this.wind.f.frequency, 380 + v * 16);
    const slide = v > 3 ? Math.max(0, Math.min(1, (d.slip - 1.6) / 4)) : 0;
    to(this.squeal.g.gain, slide * (d.rain ? 0.12 : 0.75), 0.04);
    to(this.squeal.f.frequency, 780 + slide * 380 + v * 4);
    to(this.wet.g.gain, d.rain ? Math.min(0.2, v * 0.007) : 0);
    to(this.rain.g.gain, d.rain ? 0.11 : 0, 0.5);
    to(this.jet.g.gain, d.nitro ? 0.4 : 0, 0.05);
    to(this.siren.g.gain, d.siren * 0.09, 0.15);
    to(this.siren.o.frequency, 900 - 330 * Math.cos((t % 3.4) * ((2 * Math.PI) / 3.4)), 0.03);
    if (active && t > this.hornAt) {
      this.horn();
      this.hornAt = t + 4 + Math.random() * 11;
    }
  }

  /** Someone else's horn: one or two short dual-tone beeps, off to one side and some way away. */
  private horn() {
    const c = this.ctx;
    const pan = c.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    const far = this.filter('lowpass', 900 + Math.random() * 1500, 0.4);
    const g = c.createGain();
    g.gain.value = 0;
    far.connect(g).connect(pan).connect(this.out);
    const level = 0.02 + Math.random() * 0.035;
    const beeps = 1 + Math.floor(Math.random() * 3);
    const root = 330 + Math.random() * 130;
    let t = c.currentTime + 0.02;
    for (let i = 0; i < beeps; i++) {
      const len = 0.09 + Math.random() * 0.2;
      g.gain.setTargetAtTime(level, t, 0.008);
      g.gain.setTargetAtTime(0, t + len, 0.015);
      t += len + 0.09;
    }
    for (const f of [root, root * 1.26]) {
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(far);
      o.start();
      o.stop(t + 0.2);
    }
  }

  /** Body thump for a hit; `damage` in health points. */
  impact(damage: number) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = this.filter('lowpass', 260 + damage * 40, 1);
    const g = c.createGain();
    g.gain.setValueAtTime(Math.min(1, 0.35 + damage * 0.06), c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.35);
    s.connect(f).connect(g).connect(this.out);
    s.start();
    s.stop(c.currentTime + 0.4);
  }

  close() {
    void this.ctx.close();
  }
}
