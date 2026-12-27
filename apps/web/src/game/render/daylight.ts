/**
 * What the sky gives at one moment: where the sun or the moon stands, how strong and what colour it is, the light from
 * the rest of the sky, the haze, and how far the camera opens. A pure function of the time and the weather, so every
 * player at the same moment gets the same light. Visual only.
 */
export type Rgb = [number, number, number];

export interface Daylight {
  /** Direction the light travels, normalised. */
  sun: [number, number, number];
  sunColor: Rgb;
  sunPower: number;
  /** 0 hard, dark shadows … 1 none. */
  shadowFill: number;
  /** Light from the whole sky, on faces that look up. */
  hemi: number;
  hemiColor: Rgb;
  env: number;
  fog: Rgb;
  /** Multiplies the fog density of the preset. */
  haze: number;
  exposure: number;
  /** 0–1: how much of the sunset is in the sky. */
  sunset: number;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The sun has set by here; the moon takes over from the same lamp, at zero strength so nothing jumps. */
export const SUNSET_END = 0.62;
/** Compass direction the light comes from: the sun in the photographed sky. */
const AZIMUTH = [-0.6744, 0.7384] as const;

/** `dusk` 0 day … 1 night, `rain` 0 clear … 1 monsoon. */
export function daylight(dusk: number, rain: number): Daylight {
  const d = Math.max(0, Math.min(1, dusk));
  const night = smooth(0.3, 0.8, d);
  const sunset = smooth(0.08, 0.38, d) * (1 - smooth(0.5, 0.78, d));
  const day = d < SUNSET_END;
  const height = day ? mix(51, 9, smooth(0, SUNSET_END, d)) : 48;
  const [flat, up] = [Math.cos((height * Math.PI) / 180), Math.sin((height * Math.PI) / 180)];
  const clear = day ? 5.6 * (1 - smooth(0.1, SUNSET_END, d) * 0.999) : 0.42 * smooth(SUNSET_END, 0.8, d);
  const warm = smooth(0.05, 0.45, d);
  return {
    sun: [AZIMUTH[0] * flat, -up, AZIMUTH[1] * flat],
    sunColor: day ? mix3([1, 0.95, 0.86], [1, 0.56, 0.27], warm) : [0.6, 0.74, 1],
    sunPower: clear * mix(1, 0.2, rain),
    shadowFill: mix(day ? 0.12 : 0.35, 0.65, rain),
    hemi: mix(0.46, 0.17, night) * mix(1, 0.92, rain),
    hemiColor: mix3(mix3([0.84, 0.91, 1], [1, 0.8, 0.72], sunset), [0.42, 0.56, 0.95], night),
    env: mix(mix(0.8, 0.5, rain), 0.16, night),
    fog: mix3(mix3(mix3([0.72, 0.76, 0.8], [0.86, 0.6, 0.44], sunset * 0.8), [0.47, 0.51, 0.56], rain), mix3([0.085, 0.098, 0.15], [0.09, 0.095, 0.115], rain), night),
    haze: mix(1, 1.9, rain) * mix(1, 1.25, sunset),
    exposure: mix(1.12, 1.5, night),
    sunset: sunset * (1 - rain),
  };
}

/** Strength of a shower between about half and full: it comes in waves, the same for everyone. */
export function shower(simMs: number): number {
  const t = simMs / 1000;
  return 0.78 + 0.13 * Math.sin(t * 0.21) + 0.09 * Math.sin(t * 0.083 + 2);
}
/** Sideways speed of falling drops (east, north; m/s). */
export function wind(simMs: number): [number, number] {
  const t = simMs / 1000;
  const gust = 3.2 + 1.8 * Math.sin(t * 0.17 + 1) + 1.1 * Math.sin(t * 0.61);
  const turn = 0.9 + 0.35 * Math.sin(t * 0.045);
  return [Math.sin(turn) * gust, Math.cos(turn) * gust];
}
