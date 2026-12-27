import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  nearestEdge,
  signalState,
  signalGroup,
  wrapAngle,
  forwardSpeed,
  type VehicleState,
  type RoadNetwork,
  type VehicleInput,
} from '@redline/shared';
import { dropsImage } from './hud/drops';
import { DriveAudio, type DriveSound } from './audio/DriveAudio';

// Optional driver aids modify only the driver's inputs, never server state or checkpoints.
export function assist(i: VehicleInput, s: VehicleState, net: RoadNetwork, ms: number, seed: string, rain: boolean) {
  const v = forwardSpeed(s);
  if (v < 3 || i.handbrake || i.brake > 0) return i;
  const near = nearestEdge(net, s.x, s.z),
    e = net.edges[near.edge];
  if (!e || near.clearance > 1) return i;
  const a = net.nodes[e.a]!,
    b = net.nodes[e.b]!;
  const dir = Math.atan2(b.x - a.x, b.z - a.z);
  const forward = Math.cos(dir - s.heading) > 0;
  if (!forward && e.oneway) return i;
  const h = forward ? dir : dir + Math.PI,
    turn = wrapAngle(h - s.heading);
  const target = forward ? b : a,
    d = Math.max(0, e.length * (forward ? 1 - near.t : near.t) - target.radius - 2);
  const stop =
    target.signal &&
    signalState(target.id, signalGroup(net, target.id, h), ms, seed) !== 'G' &&
    d > 0 &&
    d < 5 + (v * v) / (rain ? 13 : 17);
  const steer =
    Math.abs(i.steer) < 0.04 && d > 8 && Math.abs(turn) < 0.28 ? Math.min(0.24, Math.max(-0.24, turn * 1.6)) : i.steer;
  return { ...i, steer, ...(stop ? { throttle: 0, brake: 0.82, nitro: false } : {}) };
}
export function DriveKit({
  rain,
  glass,
  health,
  aid,
  night,
  toggleNight,
  replay,
  active = true,
  sound: live,
}: {
  /** What the car is doing right now, written every frame by the render loop. */
  sound: MutableRefObject<DriveSound>;
  rain: boolean;
  /** looking through or just over the windscreen */
  glass: boolean;
  health: number;
  aid: MutableRefObject<boolean>;
  night?: boolean;
  toggleNight?: () => void;
  /** shows the last few seconds again; only offered while the car stands still */
  replay?: () => void;
  active?: boolean;
}) {
  const [sound, setSound] = useState(false),
    [help, setHelp] = useState(false),
    [wipe, setWipe] = useState(true);
  const audio = useRef<DriveAudio | null>(null);
  const prev = useRef(100),
    layer = useRef<HTMLDivElement>(null);
  function toggle() {
    if (audio.current) {
      audio.current.close();
      audio.current = null;
      setSound(false);
      return;
    }
    audio.current = new DriveAudio();
    setSound(true);
  }
  useEffect(
    () => () => {
      audio.current?.close();
      audio.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!sound) return;
    const timer = setInterval(() => audio.current?.update(live.current, active && !document.hidden, 0.05), 50);
    return () => clearInterval(timer);
  }, [sound, active, live]);
  useEffect(() => {
    if (health + 1 < prev.current) audio.current?.impact(prev.current - health);
    if (health + 1 < prev.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      layer.current?.animate([{ background: '#ff512633' }, { background: 'transparent' }], 320);
      layer.current?.parentElement
        ?.querySelector('canvas')
        ?.animate([{ transform: 'translateY(-4px)' }, { transform: 'translateY(3px)' }, { transform: 'none' }], 180);
    }
    prev.current = health;
  }, [health]);
  return (
    <>
      <div ref={layer} className={'windshield ' + (rain && glass ? 'wet ' : '') + (wipe ? 'wiping' : '')} style={rain && glass ? { backgroundImage: dropsImage() } : undefined}>
        {rain && glass && wipe && <i />}
      </div>
      <details className="drive-kit">
        <summary>Drive</summary>
        <button aria-pressed={sound} onClick={toggle}>
          Sound {sound ? 'on' : 'off'}
        </button>
        <button
          aria-pressed={help}
          onClick={() => {
            aid.current = !help;
            setHelp(!help);
          }}
        >
          Steering + brake {help ? 'on' : 'off'}
        </button>
        {toggleNight && <button onClick={toggleNight}>{night ? 'Daylight' : 'Night'}</button>}
        {rain && glass && <button onClick={() => setWipe(!wipe)}>Wipers {wipe ? 'on' : 'off'}</button>}
        {replay && (
          <button onClick={replay} data-testid="btn-replay">
            Replay
          </button>
        )}
        <a href="/">Home</a>
      </details>
    </>
  );
}
