import { useEffect, useState, useSyncExternalStore } from 'react';
import { dismissPrompt, enterFullscreen, exitFullscreen, fullscreenState, subscribeFullscreen } from './lib/fullscreen';
import './fullscreen.css';

const useFullscreen = () => useSyncExternalStore(subscribeFullscreen, fullscreenState);

/** Enter/exit icon. Draws nothing where fullscreen is impossible or already given by the installed app. */
export function FullscreenButton() {
  const fs = useFullscreen();
  if (!fs.supported || (fs.installed && !fs.active)) return null;
  const label = fs.active ? 'Exit full screen' : 'Full screen';
  return (
    <button
      type="button"
      className="fs-btn"
      aria-label={label}
      title={label}
      data-testid="btn-fullscreen"
      data-active={fs.active}
      onClick={(e) => {
        // Drop focus, or the space bar (handbrake) would press this button again.
        e.currentTarget.blur();
        if (fs.active) void exitFullscreen();
        else enterFullscreen();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={fs.active ? 'M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5' : 'M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5'} />
      </svg>
    </button>
  );
}

/** Shown after an accidental exit. The race carries on behind it. */
export function FullscreenPrompt() {
  const fs = useFullscreen();
  if (!fs.dropped || fs.active || fs.installed) return null;
  return (
    <div className="fs-note" role="status" data-testid="fullscreen-prompt">
      <button type="button" onClick={() => enterFullscreen()}>
        Tap to return to full screen
      </button>
      <button type="button" className="fs-close" aria-label="Dismiss" onClick={dismissPrompt}>
        ×
      </button>
    </div>
  );
}

const TIP = 'redline.homescreen-tip';
/**
 * iPhone only, and only where fullscreen is missing. Not offered once a player is in a squad: the home-screen app
 * keeps its own storage, so opening it then would lose their seat.
 */
export function IphoneTip({ inline }: { inline?: boolean }) {
  const fs = useFullscreen();
  const [closed, close] = useState(() => {
    try {
      return localStorage.getItem(TIP) === '1';
    } catch {
      return false;
    }
  });
  if (closed || fs.supported || fs.installed || !/iPhone|iPod/.test(navigator.userAgent)) return null;
  return (
    <div className={inline ? 'fs-note inline' : 'fs-note'} data-testid="iphone-tip">
      <p>
        For full screen, tap <b>Share &gt; Add to Home Screen</b>, then open the game from there.
      </p>
      <button
        type="button"
        className="fs-close"
        aria-label="Dismiss"
        onClick={() => {
          close(true);
          try {
            localStorage.setItem(TIP, '1');
          } catch {
            /* private mode: it stays closed until the next visit */
          }
        }}
      >
        ×
      </button>
    </div>
  );
}

/** While a game screen is open: no page scrolling, pull-to-refresh or double-tap zoom. Other pages keep them. */
export function useGameScreen() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('game-screen');
    window.scrollTo(0, 0);
    return () => root.classList.remove('game-screen');
  }, []);
}
