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
  hood,
  speed,
  health,
  aid,
  night,
  toggleNight,
  active = true,
}: {
  rain: boolean;
  hood: boolean;
  speed: number;
  health: number;
  aid: MutableRefObject<boolean>;
  night?: boolean;
  toggleNight?: () => void;
  active?: boolean;
}) {
  const [sound, setSound] = useState(false),
    [help, setHelp] = useState(false),
    [wipe, setWipe] = useState(true);
  const engine = useRef<{ ctx: AudioContext; g: GainNode; o: OscillatorNode; f: BiquadFilterNode } | null>(null);
  const prev = useRef(100),
    layer = useRef<HTMLDivElement>(null);
  function toggle() {
    if (engine.current) {
      void engine.current.ctx.close();
      engine.current = null;
      setSound(false);
      return;
    }
    const ctx = new AudioContext();
    void ctx.resume();
    const g = ctx.createGain(),
      o = ctx.createOscillator(),
      f = ctx.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.value = 38;
    g.gain.value = 0.025;
    f.type = 'lowpass';
    f.frequency.value = 145;
    o.connect(f).connect(g).connect(ctx.destination);
    o.start();
    engine.current = { ctx, g, o, f };
    setSound(true);
  }
  useEffect(
    () => () => {
      void engine.current?.ctx.close();
      engine.current = null;
    },
    [],
  );
  useEffect(() => {
    const e = engine.current;
    if (e) {
      const t = e.ctx.currentTime;
      const gear = Math.min(5, Math.floor(speed / 32));
      e.o.frequency.setTargetAtTime(34 + (speed * 3.3) / (1 + gear * 0.45), t, 0.09);
      e.f.frequency.setTargetAtTime(115 + speed * 2, t, 0.2);
      e.g.gain.setTargetAtTime(active ? 0.035 : 0, t, 0.06);
    }
    if (health + 1 < prev.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      layer.current?.animate([{ background: '#ff512633' }, { background: 'transparent' }], 320);
      layer.current?.parentElement
        ?.querySelector('canvas')
        ?.animate([{ transform: 'translateY(-4px)' }, { transform: 'translateY(3px)' }, { transform: 'none' }], 180);
    }
    prev.current = health;
  }, [speed, health, sound, active]);
  return (
    <>
      <div ref={layer} className={'windshield ' + (rain && hood ? 'wet ' : '') + (wipe ? 'wiping' : '')}>
        {rain && hood && wipe && <i />}
      </div>
      <details className="drive-kit">
        <summary>Drive</summary>
        <button aria-pressed={sound} onClick={toggle}>
          Engine {sound ? 'on' : 'off'}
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
        {rain && hood && <button onClick={() => setWipe(!wipe)}>Wipers {wipe ? 'on' : 'off'}</button>}
        <a href="/">Home</a>
      </details>
    </>
  );
}
