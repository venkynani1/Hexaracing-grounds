import { useEffect, useRef, useState, type PointerEvent as Touch } from 'react';
import type { Control, InputState } from '../input';
import './controls.css';
const key = 'redline.steering';
function preference() {
  try {
    return localStorage.getItem(key) !== 'buttons';
  } catch {
    return true;
  }
}
function Wheel({ input }: { input: InputState }) {
  const owner = useRef<number | null>(null),
    start = useRef(0),
    [turn, rotate] = useState(0);
  const set = (v: number) => {
    input.wheel = Math.max(-1, Math.min(1, v));
    rotate(input.wheel);
  };
  const release = (e?: Touch) => {
    if (e && owner.current !== e.pointerId) return;
    owner.current = null;
    set(0);
  };
  useEffect(() => {
    const cancel = () => release();
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
      input.wheel = 0;
    };
  }, [input]);
  return (
    <div
      className="wheel"
      data-testid="steering-wheel"
      role="slider"
      tabIndex={0}
      aria-label="Steering wheel. Drag left or right"
      aria-valuenow={Math.round(turn * 100)}
      aria-valuemin={-100}
      aria-valuemax={100}
      onPointerDown={(e) => {
        if (owner.current !== null || e.button !== 0) return;
        owner.current = e.pointerId;
        start.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (owner.current === e.pointerId) {
          const dx = e.clientX - start.current;
          set((Math.sign(dx) * Math.max(0, Math.abs(dx) - 3)) / (e.currentTarget.clientWidth * 0.39));
        }
      }}
      onPointerCancel={release}
      onPointerUp={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg
        viewBox="0 0 160 160"
        style={{
          transform: 'rotate(' + turn * 116 + 'deg)',
          transition: owner.current === null ? 'transform .17s ease-out' : 'none',
        }}
      >
        <defs>
          <linearGradient id="rim" x2="0" y2="1">
            <stop stopColor="#414754" />
            <stop offset=".48" stopColor="#141922" />
            <stop offset="1" stopColor="#06090e" />
          </linearGradient>
          <linearGradient id="alloy">
            <stop stopColor="#657383" />
            <stop offset=".46" stopColor="#e4ecf3" />
            <stop offset=".62" stopColor="#a7b6c5" />
            <stop offset="1" stopColor="#475567" />
          </linearGradient>
        </defs>
        <circle cx="80" cy="80" r="69" fill="#070c152b" stroke="#050810" strokeWidth="20" />
        <path
          d="M10 59 62 63 98 63 150 59 147 83 99 92 91 148 69 148 61 92 13 83Z"
          fill="url(#alloy)"
          stroke="#171e28"
          strokeWidth="3"
        />
        <path d="M10 63 61 66 99 66 149 63 148 76 99 83 84 96 82 146H78L76 96 61 83 12 76Z" fill="#1a212c" />
        <circle cx="80" cy="80" r="68" fill="none" stroke="url(#rim)" strokeWidth="16" />
        <circle cx="80" cy="80" r="61" fill="none" stroke="#8f99a4" strokeDasharray="2 3" />
        <circle cx="80" cy="80" r="76" stroke="#ffffff70" fill="none" />
        <path d="M74 4H86V20H74Z" fill="#ff435a" />
        <circle cx="80" cy="80" r="27" fill="url(#rim)" stroke="#798591" strokeWidth="2" />
        <path d="M65 87 74 72H81L72 87ZM75 87 84 72H91L82 87Z" fill="#ff394d" />
      </svg>
    </div>
  );
}
export function Pedals({ input }: { input: InputState }) {
  const [wheel, change] = useState(preference);
  const owners = useRef(new Map<Control, number>());
  const pads = useRef(new Map<Control, HTMLButtonElement>());
  const clear = () => {
    owners.current.forEach((_, c) => input.set(c, false));
    owners.current.clear();
    pads.current.forEach((b) => b.classList.remove('down'));
    pads.current.clear();
  };
  useEffect(() => {
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      clear();
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [input]);
  const hold = (c: Control) => {
    const up = (e: Touch<HTMLButtonElement>) => {
      if (owners.current.get(c) === e.pointerId) {
        owners.current.delete(c);
        pads.current.delete(c);
        input.set(c, false);
      }
      e.currentTarget.classList.remove('down');
    };
    return {
      onPointerDown: (e: Touch<HTMLButtonElement>) => {
        if (owners.current.has(c) || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        owners.current.set(c, e.pointerId);
        pads.current.set(c, e.currentTarget);
        input.set(c, true);
        e.currentTarget.classList.add('down');
      },
      onPointerCancel: up,
      onPointerUp: up,
      onLostPointerCapture: up,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    };
  };
  return (
    <>
      <div className="rh-steer">
        <div className="steer-choice" role="group" aria-label="Steering mode">
          {(['Wheel', 'Buttons'] as const).map((mode) => (
            <button
              key={mode}
              data-testid={'mode-' + mode}
              aria-pressed={wheel === (mode === 'Wheel')}
              onClick={() => {
                if (wheel === (mode === 'Wheel')) return;
                clear();
                input.wheel = 0;
                change(mode === 'Wheel');
                try {
                  localStorage.setItem(key, mode.toLowerCase());
                } catch {}
              }}
            >
              {mode}
            </button>
          ))}
        </div>
        {wheel ? (
          <Wheel input={input} />
        ) : (
          <div className="arrows">
            {(['left', 'right'] as const).map((c) => (
              <button key={c} className="rh-pad" {...hold(c)} data-testid={'btn-' + c} aria-label={'Steer ' + c}>
                <svg viewBox="0 0 24 24">
                  <path d={c === 'left' ? 'M15 5 8 12l7 7' : 'm9 5 7 7-7 7'} />
                </svg>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="rh-pedals">
        <div className="rh-aux">
          <button className="rh-pad sm nos" {...hold('nitro')} aria-label="Nitro">
            NOS
          </button>
          <button className="rh-pad sm" {...hold('handbrake')} aria-label="Handbrake">
            DRIFT
          </button>
        </div>
        {(['brake', 'throttle'] as const).map((c) => (
          <button
            key={c}
            className={'foot ' + c}
            {...hold(c)}
            data-testid={'btn-' + c}
            aria-label={c === 'brake' ? 'Brake' : 'Throttle'}
          >
            <i />
            <span>{c === 'brake' ? 'BRAKE' : 'GAS'}</span>
          </button>
        ))}
      </div>
    </>
  );
}
