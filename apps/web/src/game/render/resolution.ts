/**
 * How many pixels the game draws, and when that changes. Visual only.
 *
 * A phone reports a screen about 400 px wide although its panel has over 1000, so a scale counted in those units gives a
 * blurred picture. Limits here are real pixels along the short side of the picture instead: the same preset looks alike on a
 * phone and on a monitor, and no preset drops below its `floor`.
 */
import type { Quality } from '../scene';

/** Pixels along the short side: the sharpest a preset draws, and the least it accepts when the device is slow. */
export const SHARPNESS: Record<Quality, { best: number; floor: number }> = {
  low: { best: 540, floor: 400 },
  medium: { best: 720, floor: 520 },
  high: { best: 1080, floor: 640 },
  ultra: { best: 1440, floor: 720 },
};
/** Where a preset starts between its floor (0) and its best (1); a fast device climbs within seconds. */
const START = 0.4;
const STEPS = 5;
const WINDOW_MS = 1000;
/** Frame rate below which pixels are given up, and above which more are drawn. */
export const SLOW_FPS = 27;
export const FAST_FPS = 45;
/** After loading or a change of preset, frame times say nothing about the device. */
const SETTLE_MS = 3000;

export interface ScreenSize {
  /** short side of the canvas in CSS pixels */
  short: number;
  /** device pixels per CSS pixel */
  dpr: number;
}

export class ResolutionGovernor {
  private level = START;
  private ceiling = 1;
  private frames: number[] = [];
  private last = -1;
  private windowAt = -1;
  private quietUntil = -1;
  private slow = 0;
  private fast = 0;
  /** Already at the floor and still slow: the caller should give up effects, not more pixels. */
  strained = false;

  /** `software`: the browser has no graphics chip to use and draws on the processor. */
  constructor(
    private quality: Quality,
    private readonly software = false,
  ) {}

  setQuality(q: Quality) {
    this.quality = q;
    this.level = START;
    this.ceiling = 1;
    this.strained = false;
    this.settle();
  }

  /** Ignore the next seconds: something is loading. */
  settle() {
    this.quietUntil = -1;
    this.last = -1;
    this.windowAt = -1;
    this.frames = [];
    this.slow = this.fast = 0;
  }

  /** CSS pixels per drawn pixel, as the engine wants it. Never finer than the screen itself. */
  scale({ short, dpr }: ScreenSize) {
    // Without a graphics chip every pixel takes time from the game itself: on low, let it keep running, blurred.
    const share = this.software && this.quality === 'low' ? 0.5 : 1;
    const best = SHARPNESS[this.quality].best * share;
    const floor = SHARPNESS[this.quality].floor * share;
    const panel = short * dpr;
    const top = Math.min(best, panel);
    const low = Math.min(floor, panel);
    return short / (low + (top - low) * this.level);
  }

  /** Call once a frame. True when the scale or `strained` changed. */
  frame(now: number): boolean {
    if (this.quietUntil < 0) this.quietUntil = now + SETTLE_MS;
    if (now < this.quietUntil || this.last < 0) {
      this.last = this.windowAt = now;
      return false;
    }
    this.frames.push(now - this.last);
    this.last = now;
    if (now - this.windowAt < WINDOW_MS || this.frames.length < 4) return false;
    // The middle frame of the last second: one long pause while a street loads does not count as a slow device.
    const mid = this.frames.sort((a, b) => a - b)[this.frames.length >> 1]!;
    this.frames = [];
    this.windowAt = now;
    const fps = 1000 / mid;
    this.slow = fps < SLOW_FPS ? this.slow + 1 : 0;
    this.fast = fps > FAST_FPS ? this.fast + 1 : 0;
    if (this.slow >= 2) {
      this.slow = 0;
      if (this.level > 0) {
        // This much was too much; do not climb back to it and stutter again.
        this.ceiling = Math.max(0, this.level - 1 / STEPS);
        this.level = this.ceiling;
        return true;
      }
      if (this.strained) return false;
      this.strained = true;
      return true;
    }
    if (this.fast >= 2 && this.level < this.ceiling) {
      this.fast = 0;
      this.level = Math.min(this.ceiling, this.level + 1 / STEPS);
      return true;
    }
    return false;
  }
}
