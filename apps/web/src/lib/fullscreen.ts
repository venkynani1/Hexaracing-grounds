/**
 * Fullscreen for players. One module owns the state, so the lobby, the race and the finale agree on it.
 * Nothing here may ever stop the game: every call copes with a browser that refuses or has no such feature.
 */
type Doc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => unknown };
type Root = HTMLElement & { webkitRequestFullscreen?: (o?: FullscreenOptions) => unknown };
type Lockable = ScreenOrientation & { lock?: (o: 'landscape') => Promise<void> };

export interface FullscreenState {
  /** this browser can show the page in fullscreen (iPhone Safari cannot) */
  supported: boolean;
  active: boolean;
  /** opened from the home screen, so there are no browser bars to hide */
  installed: boolean;
  /** the player dropped out without pressing our button (Esc, back gesture, a system dialog) */
  dropped: boolean;
}

const doc = () => document as Doc;
const current = () => doc().fullscreenElement ?? doc().webkitFullscreenElement ?? null;
const canRequest = () => {
  const root = document.documentElement as Root;
  return !!(root.requestFullscreen ?? root.webkitRequestFullscreen) && !!(doc().fullscreenEnabled ?? doc().webkitFullscreenEnabled);
};
// `display-mode: fullscreen` also matches while the page itself is in fullscreen, so it only counts without an element.
const isInstalled = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true || (!current() && matchMedia('(display-mode: fullscreen)').matches);

const CHANGE = ['fullscreenchange', 'webkitfullscreenchange'];
let state: FullscreenState = { supported: false, active: false, installed: false, dropped: false };
let entering: Promise<unknown> = Promise.resolve();
let leaving = false;
let wasActive = false;
let watching = false;
const listeners = new Set<() => void>();

function update(dropped = state.dropped) {
  const next = { supported: canRequest(), active: !!current(), installed: isInstalled(), dropped };
  if ((Object.keys(next) as (keyof FullscreenState)[]).every((k) => next[k] === state[k])) return;
  state = next;
  for (const fn of listeners) fn();
}

function onChange() {
  const active = !!current();
  if (active) update(false);
  else update(wasActive ? !leaving : state.dropped);
  wasActive = active;
  leaving = false;
}

function watch() {
  if (watching) return;
  watching = true;
  for (const e of CHANGE) document.addEventListener(e, onChange);
  matchMedia('(display-mode: fullscreen)').addEventListener?.('change', () => update());
  update();
}

/**
 * Call this FIRST in a tap handler, before any await: browsers only allow it as a direct answer to a tap.
 * Never throws and never rejects, so callers do not wait for it.
 */
export function enterFullscreen() {
  watch();
  if (!state.supported || state.active || state.installed) return;
  const root = document.documentElement as Root;
  try {
    const opts: FullscreenOptions = { navigationUI: 'hide' };
    entering = Promise.resolve(root.requestFullscreen ? root.requestFullscreen(opts) : root.webkitRequestFullscreen!(opts)).then(() => void lockLandscape(), () => undefined);
  } catch {
    /* refused: play in the normal page */
  }
}

/** Phones only allow this in fullscreen; computers and iPads refuse it. */
async function lockLandscape() {
  try {
    await (screen.orientation as Lockable | undefined)?.lock?.('landscape');
  } catch {
    /* keep whatever way the phone is held */
  }
}

/** Leave on purpose: no "return to full screen" prompt afterwards. */
export async function exitFullscreen() {
  watch();
  await entering;
  if (!current()) return;
  leaving = true;
  try {
    await (doc().exitFullscreen ? doc().exitFullscreen() : doc().webkitExitFullscreen?.());
  } catch {
    leaving = false;
  }
}

export function dismissPrompt() {
  update(false);
}

export function subscribeFullscreen(fn: () => void) {
  watch();
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export const fullscreenState = () => state;

/** Run `fn` whenever the visible area may have changed. Returns the clean-up. */
export function onViewportChange(fn: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    fn();
    // Phones report a rotation or a fullscreen switch before the new size is settled.
    clearTimeout(timer);
    timer = setTimeout(fn, 300);
  };
  const off: (() => void)[] = [];
  const on = (t: EventTarget, e: string) => (t.addEventListener(e, run), off.push(() => t.removeEventListener(e, run)));
  on(window, 'resize');
  on(window, 'orientationchange');
  for (const e of CHANGE) on(document, e);
  return () => {
    clearTimeout(timer);
    for (const f of off) f();
  };
}
