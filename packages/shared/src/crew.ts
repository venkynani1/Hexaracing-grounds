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
export function tune(p: VehicleParams, mode: Tune = 'Road'): VehicleParams {
  if (mode === 'Road') return p;
  const m = mode === 'Limited' ? { ...MODES.Chill, accel: 0.68 } : MODES[mode];
  return {
    ...p,
    engineAccel: p.engineAccel * m.accel,
    traction: (p.traction ?? 1) * Math.max(1, m.accel),
    grip: p.grip * m.grip,
    latLimit: p.latLimit * m.grip,
    fuelFactor: m.fuel,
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
  kind: 'mode' | 'call' | 'buy' | 'repair' | 'spoof' | 'scan' | 'shield' | 'resolve' | 'answer' | 'route' | 'relay';
  value: string;
  round?: number;
};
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
  course: 'Quick' | 'Short' | 'Station';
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
