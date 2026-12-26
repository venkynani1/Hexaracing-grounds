/**
 * Deterministic vehicle model shared by the server (authoritative) and the client (prediction).
 * Pure: (state, input, params, env, dt) → new state. No randomness, no wall-clock.
 *
 * Two axles, each with its own tyre: weight moves forward under braking and back under power, every tyre shares one
 * budget between slowing, pulling and turning, and an automatic six-speed box feeds the driven axle. ABS and traction
 * control keep the wheels just short of locking or spinning. Real figures aimed for: docs/PHYSICS.md.
 *
 * Frame: x = east, z = north (metres). heading 0 = north, increases clockwise (towards east).
 * forward = (sin h, cos h), right = (cos h, −sin h).
 */
import type { VehicleCode } from '../enums';

export interface VehicleParams {
  /** Engine tune and drive mode also set how close to spinning traction control lets the wheels run. */
  traction?: number;
  fuelFactor?: number;
  chargeFactor?: number;
  /** Workshop settings (`crew.ts` SETUP), all 1 when absent: grip on wet road, final drive, how hard bumps slow the car. */
  wetGrip?: number;
  finalDrive?: number;
  bumpFactor?: number;
  code: VehicleCode;
  name: string;
  /** Top speed on dry road, m/s. Identical for all cars: they differ in feel, not ceiling (DESIGN §8). */
  maxSpeed: number;
  /** Pull at peak torque in first gear, m/s² (before the tyres limit it). */
  engineAccel: number;
  brakeDecel: number;
  reverseMax: number;
  /** Steering lock, relative: 1.9 = 0.55 rad at the front wheels. */
  steerRate: number;
  /** Tyre stiffness: higher bites at a smaller slip angle. */
  grip: number;
  /** Max lateral acceleration before sliding, m/s². */
  latLimit: number;
  /** Share of the weight on the front axle at rest. */
  front: number;
  /** Centre of gravity height, m: how much weight moves under braking and power. */
  cg: number;
  /** Rear tyre grip relative to the front: higher is safer, near 1 lets the tail step out. */
  rearGrip: number;
  /** Share of the engine's pull that goes to the front wheels: 0 = rear drive. */
  driveFront: number;
  /** Resistance to changing direction, m² (yaw inertia / mass). */
  inertia: number;
  /** Rear slip angle, rad, that stability control allows before it steps in. The handbrake switches it off. */
  slideLimit: number;
  /** Torque curve as [rpm, share of peak torque]. */
  torque: readonly (readonly [number, number])[];
  /** Damage divisor: higher = more durable. */
  durability: number;
}

export interface VehicleState {
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  /** 0–100 */
  fuel: number;
  health: number;
  tires: number;
  nitro: number;
  /** Turning speed, rad/s, clockwise. Absent = 0. */
  yaw?: number;
  /** 1–6. Absent = first. */
  gear?: number;
  /** Seconds left of the current gear change, while the engine does not pull. */
  shift?: number;
  /** What the electronics are doing this step, for the dashboard: not networked, never fed back. */
  aid?: '' | 'ABS' | 'TC' | 'ESC';
}

export interface VehicleInput {
  /** −1 (left) … 1 (right) */
  steer: number;
  /** 0 … 1 */
  throttle: number;
  /** 0 … 1 (also reverse when stopped) */
  brake: number;
  nitro: boolean;
  handbrake: boolean;
}

export interface DriveEnv {
  bump?:number;
  /** water on the road */
  wet?: boolean;
  /** Surface × weather grip multiplier (road 1.0, off-road 0.6; rain ×0.8). */
  gripMul: number;
  /** Extra rolling drag off-road. */
  dragMul: number;
}

export const NEUTRAL_INPUT: VehicleInput = { steer: 0, throttle: 0, brake: 0, nitro: false, handbrake: false };

export const VEHICLE_TUNING = {
  dragCoef: 0.0004,
  rolling: 0.35,
  nitroAccel: 6,
  nitroSpeedMul: 1.38,
  nitroBurnPerS: 18,
  nitroRegenPerS: 1.5,
  /** Fuel % per world metre at full throttle: a 30-min course needs ~1 pit stop from the 75% start. */
  fuelPerMetre: 0.003,
  fuelIdlePerS: 0.002,
  /** When the tank is empty the car limps (no elimination; roadside recovery is M6). */
  limpThrottle: 0.15,
  tireWearPerSlip: 0.0045,
  maxDamagePerHit: 15,
  minHealth: 5,
  rainGrip: 0.75,
  offroadGrip: 0.6,
  offroadDrag: 3,
  wheelbase: 2.7,
  /** Slowing and pulling grip relative to sideways grip. */
  longGrip: 1.24,
  /** A tyre carrying twice its share grips this much less than twice as well. */
  loadSensitivity: 0.08,
  brakeFront: 0.64,
} as const;

/** Gear ratios relative to first, and the road speed at the red line in sixth (just past the nitro top speed). */
export const GEAR_RATIOS = [1, 0.6, 0.435, 0.345, 0.288, 0.245] as const;
export const ENGINE = { idle: 850, redline: 7000, upshift: 6700, sixthAtRedline: 55, shiftS: 0.16 } as const;
const G = 9.81;

const base = { maxSpeed: 39, brakeDecel: 14, reverseMax: 8, latLimit: 9 };

/**
 * Four cars, one performance envelope: they stop, corner and top out alike (fairness.perf.test.ts keeps course times
 * within 2 %) but reach those limits differently.
 */
export const VEHICLES: Record<VehicleCode, VehicleParams> = {
  // Rear drive, balanced, naturally aspirated: pulls hardest at 4,900 rpm.
  vortex_gt: { ...base, code: 'vortex_gt', name: 'Vortex GT', engineAccel: 11.4, steerRate: 1.9, grip: 6, durability: 1.0,
    front: 0.52, cg: 0.48, rearGrip: 1.06, driveFront: 0, inertia: 1.75, slideLimit: 0.11, torque: [[1000, 0.62], [2500, 0.82], [4900, 1], [6500, 0.9], [7000, 0.84]] },
  // Rear drive, nose-heavy, supercharged: strong everywhere, and the tail moves first.
  thunder_rs: { ...base, code: 'thunder_rs', name: 'Thunder RS', engineAccel: 11.4, steerRate: 1.75, grip: 5.4, durability: 0.95,
    front: 0.54, cg: 0.5, rearGrip: 1.02, driveFront: 0, inertia: 1.95, slideLimit: 0.16, torque: [[1000, 0.75], [3000, 1], [5500, 0.95], [7000, 0.8]] },
  // Mid engine, light nose: quickest to change direction, needs revs.
  phantom_x: { ...base, code: 'phantom_x', name: 'Phantom X', engineAccel: 11.2, steerRate: 2.1, grip: 7, latLimit: 9.4, durability: 0.85,
    front: 0.44, cg: 0.44, rearGrip: 1.07, driveFront: 0, inertia: 1.5, slideLimit: 0.1, torque: [[1000, 0.5], [3500, 0.8], [5500, 1], [7000, 0.95]] },
  // Four-wheel drive, tall and heavy: calm, runs wide before it slides, pulls from low revs.
  titan_xr: { ...base, code: 'titan_xr', name: 'Titan XR', engineAccel: 10.8, steerRate: 1.8, grip: 5.6, durability: 1.35,
    front: 0.55, cg: 0.6, rearGrip: 1.12, driveFront: 0.45, inertia: 2.15, slideLimit: 0.08, torque: [[1000, 0.7], [1800, 1], [4500, 1], [7000, 0.68]] },
};

export function initialVehicleState(x: number, z: number, heading: number, fuel = 75): VehicleState {
  return { x, z, heading, vx: 0, vz: 0, fuel, health: 100, tires: 100, nitro: 100, yaw: 0, gear: 1, shift: 0 };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function sanitizeInput(i: Partial<VehicleInput> | undefined): VehicleInput {
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : 0);
  return {
    steer: num(i?.steer, -1, 1),
    throttle: num(i?.throttle, 0, 1),
    brake: num(i?.brake, 0, 1),
    nitro: i?.nitro === true,
    handbrake: i?.handbrake === true,
  };
}

export function forwardSpeed(s: VehicleState): number {
  return s.vx * Math.sin(s.heading) + s.vz * Math.cos(s.heading);
}

/** Share of peak torque at an engine speed. */
export function torqueAt(p: VehicleParams, rpm: number): number {
  const c = p.torque;
  if (rpm <= c[0]![0]) return c[0]![1];
  for (let i = 1; i < c.length; i++) {
    const [r1, t1] = c[i]!;
    const [r0, t0] = c[i - 1]!;
    if (rpm <= r1) return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
  }
  return c[c.length - 1]![1];
}

/** Engine speed for a road speed (m/s) in a gear (1–6). Below walking pace the clutch slips, so throttle can rev it at rest. */
export function engineRpm(speed: number, gear: number, throttle = 0): number {
  const driven = drivenRpm(Math.abs(speed), gear);
  const clutch = ENGINE.idle + 1900 * throttle;
  return Math.min(ENGINE.redline, Math.max(driven, Math.abs(speed) < 5 ? clutch : ENGINE.idle));
}
const drivenRpm = (speed: number, gear: number) =>
  ((speed * GEAR_RATIOS[gear - 1]!) / (ENGINE.sixthAtRedline * GEAR_RATIOS[5])) * ENGINE.redline;

/**
 * The automatic: shifts up later the harder it is driven, and drops as many gears as the throttle asks for. A lower
 * gear is only taken if its revs stay under the lift-off shift point, so tapping an on/off pedal never makes it hunt.
 */
function pickGear(speed: number, gear: number, throttle: number): number {
  const up = 4500 + (ENGINE.upshift - 4500) * throttle;
  if (gear < 6 && drivenRpm(speed, gear) > up) return gear + 1;
  while (gear > 1 && drivenRpm(speed, gear - 1) < 2300 + 2100 * throttle) gear--;
  return gear;
}

/** Sideways tyre force (share of its limit) for a slip angle: rises, peaks at about 8°, then lets go gently. */
const TYRE_C = 1.3;
const tyre = (stiffness: number, slip: number) => Math.sin(TYRE_C * Math.atan(stiffness * slip));
/** The slip angle that gives a share of the limit: the inverse of `tyre` up to its peak. */
const slipFor = (stiffness: number, share: number) => Math.tan(Math.asin(share) / TYRE_C) / stiffness;

const SUBSTEPS = 5;

export function stepVehicle(s: VehicleState, input: VehicleInput, p: VehicleParams, env: DriveEnv, dt: number): VehicleState {
  const T = VEHICLE_TUNING;
  let sh = Math.sin(s.heading);
  let ch = Math.cos(s.heading);
  let vf = s.vx * sh + s.vz * ch;
  let vr = s.vx * ch - s.vz * sh;
  let yaw = s.yaw ?? 0;
  let heading = s.heading;
  let { x, z } = s;

  const healthFactor = s.health < 30 ? 0.75 : 1;
  const grip = env.gripMul * (env.wet ? (p.wetGrip ?? 1) : 1) * (0.7 + 0.3 * (s.tires / 100));
  const { steer, brake, handbrake } = input;
  let throttle = input.throttle;
  if (s.fuel <= 0) throttle = Math.min(throttle, T.limpThrottle);
  const useNitro = input.nitro && s.nitro > 0 && throttle > 0.1 && vf > 1;
  const vmax = p.maxSpeed * healthFactor * (useNitro ? T.nitroSpeedMul : 1);
  const impact = Math.max(0, Math.abs(vf) - 10) * (env.bump ?? 0) * (p.bumpFactor ?? 1);

  // Gearbox
  const geared = p.finalDrive ?? 1;
  let gear = s.gear ?? 1;
  let shift = Math.max(0, (s.shift ?? 0) - dt);
  if (shift === 0) {
    const next = pickGear(Math.max(0, vf) * geared, gear, throttle);
    if (next !== gear) {
      gear = next;
      // Pulling away in first is not a gear change.
      shift = vf > 2 ? ENGINE.shiftS : 0;
    }
  }
  const pull = shift > 0 ? 0 : p.engineAccel * geared * GEAR_RATIOS[gear - 1]! * throttle * torqueAt(p, engineRpm(vf * geared, gear, throttle));
  const engineBrake = throttle === 0 && vf > 3 ? 1.1 * geared * GEAR_RATIOS[gear - 1]! : 0;

  // Axles
  const a = T.wheelbase * (1 - p.front);
  const b = T.wheelbase * p.front;
  const mu = (p.latLimit * grip) / G;
  const lock = 0.55 * (p.steerRate / 1.9);
  const stiff = 3 * p.grip;
  const wanted = slipFor(stiff, Math.min(1, Math.abs(steer))) * Math.sign(steer);
  const load0F = G * p.front;
  const load0R = G - load0F;
  let aid: VehicleState['aid'] = '';
  let slide = 0;
  let ax = clamp((throttle > 0 ? pull : 0) - brake * p.brakeDecel, -mu * T.longGrip * G, mu * T.longGrip * G);
  const h = dt / SUBSTEPS;

  for (let i = 0; i < SUBSTEPS; i++) {
    const dir = vf < 0 ? -1 : 1;
    // Weight on each axle, and what each tyre can do with it.
    const moved = clamp((ax * p.cg) / T.wheelbase, -load0R * 0.8, load0F * 0.8);
    const loadF = load0F - moved;
    const loadR = load0R + moved;
    const muF = mu * (1 - T.loadSensitivity * (loadF / load0F - 1));
    const muR = mu * p.rearGrip * (1 - T.loadSensitivity * (loadR / load0R - 1));
    const longF = muF * T.longGrip * loadF;
    const longR = mu * T.longGrip * (1 - T.loadSensitivity * (loadR / load0R - 1)) * loadR;

    // Along the car: engine, brakes, and the electronics that keep both inside the tyre's budget.
    let fxF = 0;
    let fxR = 0;
    if (throttle > 0 && vf >= -0.5) {
      const drive = pull * clamp((vmax - vf) / 1.5, 0, 1);
      const tc = Math.min(0.99, 0.91 * (p.traction ?? 1)) * (1 - 0.35 * Math.abs(steer));
      const wantF = drive * p.driveFront;
      const wantR = drive - wantF;
      fxF = Math.min(wantF, longF * tc);
      fxR = Math.min(wantR, longR * tc);
      if (fxF + fxR < drive * 0.97) aid = 'TC';
    } else if (throttle > 0) fxR = Math.min(5 * throttle, longR); // rolling back: the throttle first stops the car
    if (brake > 0) {
      if (vf > 0.3) {
        const abs = 0.97 * (1 - 0.18 * Math.abs(steer));
        const want = p.brakeDecel * brake;
        const bF = Math.min(want * T.brakeFront, longF * abs);
        const bR = Math.min(want * (1 - T.brakeFront), longR * abs * (1 - 0.4 * Math.abs(steer)));
        if (bF + bR < want * 0.97 && vf > 3) aid = 'ABS';
        fxF -= bF;
        fxR -= bR;
      } else if (throttle === 0) fxR -= vf > -p.reverseMax ? Math.min(5 * brake, longR) : 0;
    }
    fxR -= engineBrake;
    let rearHold = 1;
    if (handbrake && vf > 0.3) {
      fxR = -0.72 * longR;
      rearHold = 0.3;
    }
    fxF = clamp(fxF, -longF, longF);
    fxR = clamp(fxR, -longR, longR);

    // Across the car. The wheel asks for a share of the front tyres' limit, so half lock is half the turn at any speed,
    // and self-centring lets the front wheels follow a slide instead of fighting it.
    const speed = Math.hypot(vf, vr);
    const roll = Math.max(Math.abs(vf), 1);
    const slipF = Math.atan2(vr + a * yaw, roll);
    const slipR = Math.atan2(vr - b * yaw, roll);
    const hi = steer > 0 ? steer * lock : yaw > 0 ? 0 : lock;
    const lo = steer < 0 ? steer * lock : yaw < 0 ? 0 : -lock;
    const wheel = clamp(wanted + slipF, lo, hi);
    const sideF = muF * loadF * Math.sqrt(Math.max(0.02, 1 - (fxF / longF) ** 2));
    const sideR = muR * loadR * rearHold * (handbrake ? 1 : Math.sqrt(Math.max(0.02, 1 - (fxR / longR) ** 2)));
    const fyF = sideF * tyre(stiff, wheel - slipF);
    const fyR = -sideR * tyre(stiff, slipR);
    const drag = T.dragCoef * vf * Math.abs(vf) + (vf === 0 ? 0 : dir) * (T.rolling * env.dragMul + impact * 1.5);
    ax = fxF + fxR - fyF * Math.sin(wheel);
    const gain = ax - drag + (useNitro && vf < vmax ? T.nitroAccel : 0);

    // Below walking pace tyres roll without slipping: blend into a car that simply follows its front wheels.
    const free = vf < 0 && -vf <= p.reverseMax + 0.5 ? 0 : clamp((speed - 1.5) / 3, 0, 1);
    const rollYaw = (vf * Math.tan(steer * lock)) / T.wheelbase;
    const settle = Math.min(1, h * 14);
    // Stability control: once the tail passes the car's limit, brake one front wheel against the spin.
    const over = handbrake ? 0 : Math.abs(slipR) - p.slideLimit;
    const catchIt = over > 0 && slipR * yaw < 0 ? -Math.sign(yaw) * Math.min(4 * grip, 40 * over) : 0;
    if (catchIt && speed > 4) aid = 'ESC';
    const side = mu * G * h;
    const yawFree = yaw + ((a * fyF * Math.cos(wheel) - b * fyR) / p.inertia + catchIt) * h;
    const yawRoll = yaw + (rollYaw - yaw) * settle;
    const vrFree = vr + (fyF * Math.cos(wheel) + fyR - vf * yaw) * h;
    const vrRoll = vr + clamp(b * rollYaw - vr, -side, side);
    const vf0 = vf;
    vf += (gain + free * vr * yaw) * h;
    // Braking and friction stop the car, they never push it the other way.
    if (vf0 > 0 && vf < 0 && (brake > 0 || throttle === 0)) vf = 0;
    else if (vf0 < 0 && vf > 0 && throttle === 0) vf = 0;
    vf = clamp(vf, -p.reverseMax, p.maxSpeed * T.nitroSpeedMul + 1);
    yaw = yawFree * free + yawRoll * (1 - free);
    vr = vrFree * free + vrRoll * (1 - free);
    if (Math.abs(vf) < 0.05 && Math.abs(vr) < 0.05 && throttle === 0 && !(brake > 0 && vf <= 0)) vf = vr = yaw = 0;
    else if (Math.abs(vf) < 0.02) yaw = 0;

    heading += yaw * h;
    sh = Math.sin(heading);
    ch = Math.cos(heading);
    x += (vf * sh + vr * ch) * h;
    z += (vf * ch - vr * sh) * h;
    slide += (Math.abs(fyF + fyR) / 6 + Math.max(0, Math.abs(vr - b * yaw) - 1.5) + (aid === 'ABS' ? 0.8 : 0)) / SUBSTEPS;
  }

  const vx = vf * sh + vr * ch;
  const vz = vf * ch - vr * sh;
  const dist = Math.hypot(vx, vz) * dt;
  const fuel = Math.max(0, s.fuel - T.fuelIdlePerS * dt - T.fuelPerMetre * (p.fuelFactor ?? 1) * dist * (0.35 + 0.65 * throttle));
  const tires = Math.max(0, s.tires - impact * dt * 0.12 - T.tireWearPerSlip * slide * dt);
  const nitro = useNitro ? Math.max(0, s.nitro - T.nitroBurnPerS * dt) : Math.min(100, s.nitro + T.nitroRegenPerS * (p.chargeFactor ?? 1) * dt);

  return { x, z, heading: wrapAngle(heading), vx, vz, fuel, health: s.health, tires, nitro, yaw, gear, shift, aid };
}

export function wrapAngle(a: number): number {
  const TAU = Math.PI * 2;
  a = a % TAU;
  return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a;
}

/** Bounded collision damage. Health never reaches 0: no elimination. */
export function applyImpact(s: VehicleState, impactSpeed: number, p: VehicleParams): VehicleState {
  const T = VEHICLE_TUNING;
  const dmg = Math.min(T.maxDamagePerHit, (Math.max(0, impactSpeed - 2) * 1.2) / p.durability);
  return { ...s, health: Math.max(T.minHealth, s.health - dmg) };
}

export function driveEnv(onRoad: boolean, rain: boolean): DriveEnv {
  const T = VEHICLE_TUNING;
  return { gripMul: (onRoad ? 1 : T.offroadGrip) * (rain ? T.rainGrip : 1), dragMul: onRoad ? 1 : T.offroadDrag, ...(rain ? { wet: true } : {}) };
}
