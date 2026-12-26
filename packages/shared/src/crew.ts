import type { Role } from './enums';
import type { VehicleParams } from './sim/vehicle';

// The allocations sum to 100. Fan and capacitor behaviour lives on the server.
export const MODES = {
  Road: { split: [45, 30, 25], accel: 1, grip: 1, fuel: 1, regen: 1, note: 'Balanced output' },
  Sprint: { split: [74, 12, 14], accel: 1.16, grip: 1, fuel: 1.23, regen: 0.6, note: '+16% acceleration, high heat' },
  Eco: { split: [32, 28, 40], accel: 0.83, grip: 1, fuel: 0.74, regen: 1.3, note: 'Save 26% driving fuel' },
  Chill: { split: [25, 60, 15], accel: 0.8, grip: 1, fuel: 1, regen: 0.7, note: 'Rapid cooling, lower torque' },
  Wet: { split: [38, 32, 30], accel: 0.9, grip: 1.15, fuel: 1.08, regen: 1, note: '+15% grip, lower torque' },
} as const;
export type Mode = keyof typeof MODES;
export type Tune = Mode | 'Limited';

/**
 * The Engineer's workshop settings: three choices each, and every gain costs something elsewhere, so no combination is
 * simply better. Factors multiply the car's own figures. `wet` counts on wet road only, `bump` is how hard a breaker or
 * a broken patch slows the car.
 */
export const SETUP = {
  tyres: [
    { name: '26 psi', note: 'More grip in the dry, floats on water, uses more fuel', side: 1.03, wet: 0.91, fuel: 1.04 },
    { name: '32 psi', note: 'Standard pressure' },
    { name: '38 psi', note: 'Cuts through standing water, less grip in the dry', side: 0.97, wet: 1.09, fuel: 0.97 },
  ],
  gears: [
    { name: 'Short', note: 'Gains speed faster on the open road, more gear changes in town', drive: 1.08, fuel: 1.03 },
    { name: 'Standard', note: 'Standard final drive' },
    { name: 'Tall', note: 'Cleaner away from a stop and saves fuel, slower on the open road', drive: 0.92, fuel: 0.97 },
  ],
  ride: [
    { name: 'Soft', note: 'Rides breakers and broken road, leans more in corners', side: 0.985, bump: 0.55, cg: 1.08 },
    { name: 'Standard', note: 'Standard springs' },
    { name: 'Firm', note: 'Sharper in corners, breakers hit hard', side: 1.015, bump: 1.4, cg: 0.93 },
  ],
} as const satisfies Record<string, readonly SetupChoice[]>;
interface SetupChoice {
  name: string;
  note: string;
  side?: number;
  wet?: number;
  fuel?: number;
  drive?: number;
  bump?: number;
  cg?: number;
}
export type SetupPart = keyof typeof SETUP;
export const SETUP_PARTS = Object.keys(SETUP) as SetupPart[];
/** One digit per part, in the order of SETUP_PARTS. */
export const STANDARD_SETUP = '111';
/** Fitting a part takes this long before the next one can be changed. */
export const SETUP_LOCK_MS = 15_000;
export const validSetup = (s: unknown): s is string => typeof s === 'string' && /^[012]{3}$/.test(s);

function fit(p: VehicleParams, setup: string): VehicleParams {
  if (setup === STANDARD_SETUP || !validSetup(setup)) return p;
  const q = { ...p };
  SETUP_PARTS.forEach((part, i) => {
    const c: SetupChoice = SETUP[part][Number(setup[i])]!;
    q.latLimit *= c.side ?? 1;
    q.wetGrip = (q.wetGrip ?? 1) * (c.wet ?? 1);
    q.fuelFactor = (q.fuelFactor ?? 1) * (c.fuel ?? 1);
    q.finalDrive = (q.finalDrive ?? 1) * (c.drive ?? 1);
    q.bumpFactor = (q.bumpFactor ?? 1) * (c.bump ?? 1);
    q.cg *= c.cg ?? 1;
  });
  return q;
}

export function tune(car: VehicleParams, mode: Tune = 'Road', setup = STANDARD_SETUP): VehicleParams {
  const p = fit(car, setup);
  if (mode === 'Road') return p;
  const m = mode === 'Limited' ? { ...MODES.Chill, accel: 0.68 } : MODES[mode];
  return {
    ...p,
    engineAccel: p.engineAccel * m.accel,
    traction: (p.traction ?? 1) * Math.max(1, m.accel),
    grip: p.grip * m.grip,
    latLimit: p.latLimit * m.grip,
    fuelFactor: m.fuel * (p.fuelFactor ?? 1),
    chargeFactor: m.regen,
  };
}
export const STORE = {
  Fuel: { price: 65, detail: '+10% fuel' },
  Repair: { price: 80, detail: '+15 health' },
  Tyres: { price: 60, detail: '+25% tread' },
  Boost: { price: 55, detail: 'Refill nitro' },
  Battery: { price: 50, detail: '+40 charge' },
  Cover: { price: 45, detail: '90s intel shield' },
};
export const CALLS: Record<Role, string[]> = {
  RACER: ['Copy', 'Need repairs', 'Which turn?', 'Need boost', 'Going to pit'],
  ENGINEER: ['Boost now', 'Cool down', 'Pit required', 'Low fuel', 'Systems green'],
  DECEIVER: ['Rival near', 'Route compromised', 'All clear', 'Shield up', 'Verify report'],
  CAPTAIN: ['Turn left', 'Turn right', 'Straight', 'Brake', 'Pit now', 'Hold course'],
};
export const OPS = [
  { title: 'Blackout', mode: 'Eco', goal: 'Save power', speed: 25, max: 68 },
  { title: 'Convoy intercept', mode: 'Sprint', goal: 'Close the gap', speed: 54, max: 155 },
  { title: 'Cold restart', mode: 'Chill', goal: 'Stabilise coolant', speed: 18, max: 62 },
  { title: 'Storm drill', mode: 'Wet', goal: 'Test wet traction', speed: 28, max: 84 },
  { title: 'Secure delivery', mode: 'Road', goal: 'Keep the parcel steady', speed: 35, max: 95 },
] as const;
export const ITEMS = Object.keys(STORE) as (keyof typeof STORE)[];
export const MODE_LIST = Object.keys(MODES) as Mode[];
export type Order = {
  kind: 'mode' | 'setup' | 'call' | 'buy' | 'repair' | 'spoof' | 'scan' | 'shield' | 'resolve' | 'answer' | 'route' | 'relay';
  value: string;
  round?: number;
};
export type RoadReport = { rev: number; slow: [edge: number, share: number][] };
export type VoicePacket = { to: Role | 'all'; kind: 'join' | 'leave' | 'offer' | 'answer' | 'ice'; body: string };
export type CrewView = {
  heat: number;
  battery: number;
  mode: Mode;
  limited: boolean;
  credits: number;
  purchased: number;
  shield: number;
  lock: number;
  fix: number;
  scan: number;
  spoof: number;
  count: number;
  call: string;
  note: string;
  broadcast: string;
  course: 'Quick' | 'Short' | 'Safe' | 'Station';
  /** workshop settings, one digit per part of SETUP */
  setup: string;
  /** seconds until the next part can be fitted */
  fitting: number;
  /** Racer and Captain: slow roads right now, as [edge, share of the usual speed]; `rev` changes when the list does */
  roads?: RoadReport;
  /** Captain: rain now, and in how many seconds that changes (null: not in the forecast) */
  weather?: { rain: boolean; changesIn: number | null };
  task: {
    id: number;
    left: number;
    drive: number;
    ready: Role[];
    prompt: string;
    choices: string[];
    key: string;
    relayed: string;
    done: boolean;
  } | null;
  packet: { text: string; check?: string; remaining: number; expires: number } | null;
  radar: { cid: number; name: string; m: number; angle: number; fuel?: number; health?: number }[];
  personal: { title: string; value: number; goal: number }[];
  awards: string[];
};
