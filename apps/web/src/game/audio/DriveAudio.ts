/**
 * Car and street sound, synthesised in the browser (no recordings, nothing to download or license).
 *  - engine: starter and first catch, uneven idle, firing-order harmonics that follow rpm through six gears, brighter and
 *    louder under load, with a cut on shifts and pops on a closed throttle. Each car has its own voice (`voices.ts`)
 *  - forced induction: turbo whistle that lags the throttle and vents on lift-off, or a supercharger's whine
 *  - tyres: road roar with speed, squeal with sideways slip, hiss on a wet road
 *  - air: wind with speed squared, nitro jet
 *  - street: vehicles heard coming, passing and going (level, side and pitch from their real movement), an ambulance's siren when one is near, low city rumble, rain, and the occasional two-tone horn somewhere in the traffic
 * Everything is driven by what the car is actually doing. Sound never affects the game.
 */
import { ENGINE, TRAFFIC_TYPE_BY_CODE, engineRpm, type VehicleCode, type VehicleState } from '@redline/shared';
import { ENGINE_VOICES, Passing, TRAFFIC_VOICES, passingLevel, type EngineVoice, type Listener } from './voices';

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
  /** whose engine this is */
  car: VehicleCode;
  /** heard from the driver's seat, behind glass */
  inside: boolean;
  /** where you are, and the traffic around you */
  at: Listener | null;
  around: readonly { id: number; type: number; x: number; z: number }[];
}
export const silentDrive = (): DriveSound => ({ speed: 0, throttle: 0, slip: 0, nitro: false, rain: false, rpm: ENGINE.idle, shifting: false, siren: 0, car: 'vortex_gt', inside: false, at: null, around: [] });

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
  private readonly grit: WaveShaperNode;
  private readonly cabin: BiquadFilterNode;
  private readonly roof: { f: BiquadFilterNode; g: GainNode };
  /** turbo whistle and blower whine */
  private readonly boost: { o: OscillatorNode; g: GainNode }[] = [];
  private readonly passers: { id: number; o: OscillatorNode; f: BiquadFilterNode; g: GainNode; tyre: GainNode; pan: StereoPannerNode }[] = [];
  private readonly passing = new Passing();
  private voice: EngineVoice = ENGINE_VOICES.vortex_gt;
  private car: VehicleCode | null = null;
  private spool = 0;
  private lastLoad = 0;
  private popsUntil = 0;
  /** when the engine catches; Infinity until the sound is first active */
  private catchAt = Infinity;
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
    this.cabin = this.filter('lowpass', 18000, 0.4);
    this.out.connect(this.cabin).connect(limiter).connect(c.destination);

    // Two seconds of white noise feeds every broadband layer.
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const grit = (this.grit = c.createWaveShaper());
    this.engineTone = this.filter('lowpass', 300, 0.8);
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0;
    for (const cents of [-5, 6]) {
      const o = c.createOscillator();
      o.detune.value = cents;
      o.connect(grit);
      o.start();
      this.osc.push(o);
    }
    grit.connect(this.engineTone).connect(this.engineGain).connect(this.out);
    this.setCar('vortex_gt');
    for (const type of ['sine', 'triangle'] as const) {
      const o = c.createOscillator();
      o.type = type;
      const g = c.createGain();
      g.gain.value = 0;
      o.connect(g).connect(this.out);
      o.start();
      this.boost.push({ o, g });
    }
    for (let i = 0; i < 3; i++) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      const f = this.filter('lowpass', 600, 0.7);
      const g = c.createGain();
      g.gain.value = 0;
      const tyre = c.createGain();
      tyre.gain.value = 0;
      const pan = c.createStereoPanner();
      o.connect(f).connect(g).connect(pan);
      const n = c.createBufferSource();
      n.buffer = this.noise;
      n.loop = true;
      n.connect(this.filter('bandpass', 750, 0.6)).connect(tyre).connect(pan);
      n.start(0, i * 0.6);
      pan.connect(this.out);
      o.start();
      this.passers.push({ id: -1, o, f, g, tyre, pan });
    }

    this.road = this.layer('lowpass', 180, 0.4);
    this.wind = this.layer('bandpass', 500, 0.5);
    this.squeal = this.layer('bandpass', 950, 9);
    this.wet = this.layer('highpass', 2600, 0.3);
    this.rain = this.layer('bandpass', 5200, 0.35);
    this.roof = this.layer('lowpass', 620, 1.4);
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

  private setCar(car: VehicleCode) {
    if (car === this.car) return;
    this.car = car;
    this.voice = ENGINE_VOICES[car];
    const { orders, grit } = this.voice;
    const wave = this.ctx.createPeriodicWave(new Float32Array(orders.length), Float32Array.from(orders));
    for (const o of this.osc) o.setPeriodicWave(wave);
    this.grit.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * grit + 0.18) * 0.8);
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
    this.setCar(d.car);
    const V = this.voice;
    to(this.cabin.frequency, d.inside ? 2600 : 18000, 0.1);
    if (active && this.catchAt === Infinity) this.catchAt = d.speed > 3 ? t : this.crank(t);
    const running = t >= this.catchAt;
    // It catches with a flare of revs, then settles. The flywheel has inertia: revs chase the gearbox instead of jumping.
    if (running && this.rpm < ENGINE.idle * 0.6) this.rpm = 2100;
    const lope = d.rpm < ENGINE.idle * 1.2 ? (Math.random() - 0.5) * 2 * V.lope : 0;
    this.rpm = running ? this.rpm + (d.rpm + lope - this.rpm) * (1 - Math.exp(-dt * (this.rpm > d.rpm + 900 && d.speed < 1 ? 3 : 9))) : 0;
    const load = d.shifting ? 0.05 : d.throttle;
    const rev = this.rpm / ENGINE.redline;
    for (const o of this.osc) to(o.frequency, this.rpm / 120, 0.03);
    to(this.engineTone.frequency, 340 + V.bright * (rev * 900 + load * (500 + rev * 1900)), 0.05);
    // Off the throttle at high revs the engine holds the car back: quieter, but still there.
    to(this.engineGain.gain, running ? V.level * (0.09 + rev * 0.1 + load * 0.17) : 0, 0.05);
    this.induction(load, rev, t, dt);
    this.pops(load, rev, t);
    this.traffic(d, dt, to);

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
    to(this.roof.g.gain, d.rain && d.inside ? 0.34 : 0, 0.4);
    to(this.jet.g.gain, d.nitro ? 0.4 : 0, 0.05);
    to(this.siren.g.gain, d.siren * 0.09, 0.15);
    to(this.siren.o.frequency, 900 - 330 * Math.cos((t % 3.4) * ((2 * Math.PI) / 3.4)), 0.03);
    if (active && t > this.hornAt) {
      this.horn();
      this.hornAt = t + 4 + Math.random() * 11;
    }
  }

  /** Starter motor for most of a second; returns when the engine fires. */
  private crank(t: number) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(92, t);
    o.frequency.linearRampToValueAtTime(128, t + 0.8);
    const g = c.createGain();
    g.gain.value = 0;
    // each compression stroke slows it: a chug nine times a second
    for (let i = 0; i < 7; i++) {
      g.gain.setTargetAtTime(0.2, t + i * 0.11, 0.012);
      g.gain.setTargetAtTime(0.05, t + i * 0.11 + 0.05, 0.02);
    }
    g.gain.setTargetAtTime(0, t + 0.8, 0.02);
    o.connect(this.filter('bandpass', 900, 0.7)).connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 1);
    this.rpm = 0;
    return t + 0.78;
  }

  private induction(load: number, rev: number, t: number, dt: number) {
    const V = this.voice;
    const [whistle, blower] = this.boost as [{ o: OscillatorNode; g: GainNode }, { o: OscillatorNode; g: GainNode }];
    const target = load * Math.min(1, rev * 1.5);
    this.spool += (target - this.spool) * (1 - Math.exp(-dt * (target > this.spool ? 1.8 : 5)));
    if (V.turbo && this.lastLoad > 0.5 && load < 0.2 && this.spool > 0.45) this.burst(2400, 0.16 * V.turbo * this.spool, 0.28, 'bandpass');
    whistle.o.frequency.setTargetAtTime(2200 + this.spool * 5200, t, 0.05);
    whistle.g.gain.setTargetAtTime(V.turbo * this.spool ** 2 * 0.028, t, 0.06);
    blower.o.frequency.setTargetAtTime(300 + rev * 3300, t, 0.03);
    blower.g.gain.setTargetAtTime(V.whine * (0.006 + load * 0.035) * Math.min(1, rev * 1.6), t, 0.05);
  }

  /** Unburnt fuel going off in the exhaust just after a lift-off at high revs. */
  private pops(load: number, rev: number, t: number) {
    if (this.lastLoad > 0.6 && load < 0.1 && rev > 0.55) this.popsUntil = t + 0.3 + this.voice.crackle * 0.6;
    if (load < 0.1 && t < this.popsUntil && Math.random() < 0.5 * this.voice.crackle) this.burst(500 + Math.random() * 500, 0.1 + Math.random() * 0.2, 0.05, 'lowpass');
    this.lastLoad = load;
  }

  private burst(hz: number, level: number, len: number, type: BiquadFilterType) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const g = c.createGain();
    g.gain.setValueAtTime(level, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0008, c.currentTime + len);
    s.connect(this.filter(type, hz, 0.8)).connect(g).connect(this.out);
    s.start(0, Math.random() * 1.5);
    s.stop(c.currentTime + len + 0.02);
  }

  /** Three voices follow the three nearest vehicles; a voice only changes vehicle once it has gone quiet or its own has left. */
  private traffic(d: DriveSound, dt: number, to: (p: AudioParam, v: number, tau?: number) => void) {
    const near = d.at ? this.passing.hear(d.around, d.at, dt, this.passers.length) : [];
    const free = near.filter((h) => !this.passers.some((p) => p.id === h.id));
    for (const p of this.passers) {
      let h = near.find((q) => q.id === p.id);
      if (!h && p.g.gain.value < 0.004) h = free.shift();
      p.id = h?.id ?? (p.g.gain.value < 0.004 ? -1 : p.id);
      if (!h) {
        to(p.g.gain, 0, 0.12);
        to(p.tyre.gain, 0, 0.12);
        continue;
      }
      const v = TRAFFIC_VOICES[TRAFFIC_TYPE_BY_CODE[h.type] ?? 'car'];
      const level = passingLevel(h.distance);
      // each vehicle's engine is a little different, and works harder with speed
      to(p.o.frequency, v.hz * (0.88 + (h.id % 13) * 0.02) * (1 + h.speed * 0.045) * h.doppler, 0.05);
      to(p.f.frequency, v.tone * (0.7 + h.speed * 0.05) * h.doppler, 0.05);
      to(p.g.gain, level * v.level * 0.4, 0.06);
      to(p.tyre.gain, level * Math.min(1, h.speed / 14) * 0.6, 0.06);
      to(p.pan.pan, h.pan * 0.85, 0.05);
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
