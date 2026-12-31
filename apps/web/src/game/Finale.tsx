import { useEffect, useRef, useState } from 'react';
import {
  CAR_FLAG_GHOST,
  Interpolator,
  type ClockState,
  type ConvoyTimeline,
  type Standing,
  type WorldMap,
} from '@redline/shared';
import { FullscreenButton, FullscreenPrompt, useGameScreen } from '../Fullscreen';
import { onViewportChange } from '../lib/fullscreen';
import { GameScene } from './scene';
import { autoQuality } from './render/autoQuality';
import type { WorldFeed } from './RacerView';

/**
 * Welcome Convoy + Championship Reveal (SPEC Part 15/16). Every phone, the host and the projector render the SAME
 * convoy: the real squad cars at their server positions (map channel, 5 Hz), following one shared timeline.
 */
export default function Finale(props: {
  map: WorldMap;
  seed: string;
  clock: ClockState | null;
  offset: number;
  subscribe: (fn: (m: WorldFeed) => void) => () => void;
  timeline: ConvoyTimeline | null;
  standings: Standing[] | null;
  myTeamId?: string;
  player?: string;
  playerRole?: string;
  accolades?: string[];
  onDownloadLetter?: () => Promise<void>;
  /** projector: show the replay control */
  projector?: boolean;
}) {
  useGameScreen();
  const canvas = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [err, setErr] = useState('');
  const [letterMsg, setLetterMsg] = useState('');
  // Championship reveal: results are locked server-side; this only paces the presentation.
  // 0 final transmission → 1 places 11+ → 2 places 4–10 → 3 third → 4 second → 5 champion + members → 6 full board
  const [step, setStep] = useState(0);
  const [replay, setReplay] = useState(0);
  useEffect(() => {
    if (!props.standings) return;
    setStep(0);
    const id = setInterval(() => setStep((x) => Math.min(6, x + 1)), 4000);
    return () => clearInterval(id);
  }, [props.standings, replay]);

  useEffect(() => {
    let game: GameScene;
    try {
      game = new GameScene(canvas.current!, props.map, props.seed, autoQuality());
    } catch (e) {
      setErr(`3D not available: ${(e as Error).message}`);
      return;
    }
    const cars = new Interpolator<{ id: number; x: number; z: number; heading: number; name: string; teamId: string }>(
      250,
    );
    const unsub = props.subscribe((m) => {
      if (m.t === 'map')
        cars.push(
          m.serverTime,
          m.cars.map(([cid, teamId, name, x, z, h]) => ({ id: cid, teamId, name, x, z, heading: h })),
        );
    });
    game.startCelebration();
    const t0 = performance.now();
    game.engine.runRenderLoop(() => {
      const t = (performance.now() - t0) / 1000;
      const now = Date.now() + propsRef.current.offset;
      const list = cars.sample(now);
      game.updateOthers(list.map((c) => ({ ...c, colorKey: c.teamId, label: c.name, ghost: false, braking: false })));
      // Follow the convoy lead (order 0 in the timeline), or the centroid.
      const leadCid = propsRef.current.timeline?.slots.find((s) => s.order === 0)?.cid;
      const lead = list.find((c) => c.id === leadCid) ?? list[0];
      if (lead) game.cinematic(lead.x, lead.z, t);
      game.tickCelebration(t);
      game.scene.render();
      game.adaptResolution();
    });
    const offViewport = onViewportChange(() => game.engine.resize());
    return () => {
      unsub();
      offViewport();
      game.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.map, props.seed]);
  void CAR_FLAG_GHOST;

  const squads = props.timeline?.slots.length ?? 0;
  const mine = props.standings?.find((s) => s.teamId === props.myTeamId);
  return (
    <div className="finale" data-testid="finale">
      <canvas ref={canvas} className="game-canvas" />
      {err && <div className="racer-error">{err}</div>}
      {!props.projector && (
        <>
          <FullscreenButton />
          <FullscreenPrompt />
        </>
      )}
      <div className="finale-text">
        <div data-testid="finale-line-1">
          {squads || 30} SQUAD{squads === 1 ? '' : 'S'}.
        </div>
        <div>{(squads || 30) * 4} PLAYERS.</div>
        <div>ONE DESTINATION.</div>
        <div className="welcome">WELCOME TO HEXAWARE.</div>
      </div>
      {props.timeline && (
        <div className="finale-note">
          Welcome Convoy — all {props.timeline.slots.length} real squad car
          {props.timeline.slots.length === 1 ? '' : 's'}, one timeline.{' '}
          {props.timeline.slots.filter((s) => s.assisted).length > 0 &&
            `${props.timeline.slots.filter((s) => s.assisted).length} squad(s) joined via disclosed assisted entry.`}
        </div>
      )}
      {props.standings && (
        <div className="podium" data-testid="podium">
          <h2>Championship</h2>
          <audio
            aria-label="Victory cue"
            style={{ width: '100%', height: 32 }}
            controls
            preload="metadata"
            src="/assets/final.mp3"
          />
          {mine && props.player && (
            <>
              <p>
                {props.player} · {props.accolades?.join(' / ') || props.playerRole}
              </p>
              <button
                className="btn"
                onClick={() => certificate(props.player!, props.playerRole!, mine, props.accolades ?? [])}
              >
                Save driver &amp; crew certificate
              </button>
            </>
          )}
          <div className="reveal" data-testid="reveal" data-step={step}>
            {step === 0 && <div className="reveal-big">FINAL TRANSMISSION — results locked</div>}
            {step === 1 && (
              <div className="reveal-group">
                {props.standings
                  .filter((x) => x.rank > 10)
                  .map((x) => (
                    <span key={x.teamId}>
                      #{x.rank} {x.name} · {x.total}
                    </span>
                  ))}
              </div>
            )}
            {step === 2 && (
              <div className="reveal-group">
                {props.standings
                  .filter((x) => x.rank >= 4 && x.rank <= 10)
                  .map((x) => (
                    <span key={x.teamId}>
                      #{x.rank} {x.name} · {x.total}
                    </span>
                  ))}
              </div>
            )}
            {step >= 3 &&
              step <= 5 &&
              (() => {
                const r = step === 3 ? 3 : step === 4 ? 2 : 1;
                const t = props.standings!.find((y) => y.rank === r);
                return t ? (
                  <div className={`reveal-big place-${r}`} data-testid={`reveal-place-${r}`}>
                    {r === 1 ? 'CHAMPIONS' : r === 2 ? 'SECOND PLACE' : 'THIRD PLACE'}: {t.name} · {t.total}
                    {r === 1 && t.members?.length ? (
                      <div className="reveal-members">{t.members.join(' · ')}</div>
                    ) : null}
                  </div>
                ) : null;
              })()}
            {props.projector && (
              <button className="btn ghost" onClick={() => setReplay((n) => n + 1)} data-testid="reveal-replay">
                Replay reveal
              </button>
            )}
          </div>
          {step >= 6 && <RoleAwards standings={props.standings} />}
          <ol>
            {props.standings.slice(0, 10).map((s) => (
              <li key={s.teamId} className={s.teamId === props.myTeamId ? 'me' : ''}>
                <span className="rank">{s.rank}</span> {s.name} <b>{s.total}</b>
              </li>
            ))}
          </ol>
          {mine && (
            <p data-testid="my-result">
              Your squad: #{mine.rank} · {mine.total} pts
            </p>
          )}
          {props.onDownloadLetter && (
            <button
              className="btn primary"
              data-testid="download-letter"
              onClick={async () => {
                setLetterMsg('Preparing…');
                try {
                  await props.onDownloadLetter!();
                  setLetterMsg('Downloaded ✓');
                } catch (e) {
                  setLetterMsg((e as Error).message);
                }
              }}
            >
              Download your commemorative letter (PDF)
            </button>
          )}
          {letterMsg && (
            <span className="hint" data-testid="letter-msg">
              {' '}
              {letterMsg}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function certificate(player: string, role: string, s: Standing, badges: string[]) {
  const c = document.createElement('canvas');
  c.width = 1500;
  c.height = 900;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0b1221';
  g.fillRect(0, 0, 1500, 900);
  g.lineWidth = 3;
  g.strokeStyle = '#c4a772';
  g.strokeRect(40, 40, 1420, 820);
  g.textAlign = 'center';
  const label = (str: string, y: number, sz: number, color = '#f7f7ff') => {
    g.fillStyle = color;
    g.font = 'bold ' + sz + 'px system-ui';
    g.fillText(str, 750, y, 1300);
  };
  label('CODE REDLINE    /    ROAD TO HEXAWARE', 155, 33, '#ff5767');
  label('CERTIFICATE OF PARTICIPATION', 250, 28, '#c4a772');
  label(player, 395, 94);
  label(role + '    /    ' + s.name, 482, 42, '#8edbff');
  label('Squad rank  #' + s.rank + '    •    ' + s.total + ' points', 575, 40);
  label(badges.join('    /    ') || 'Race crew', 671, 33, '#e0bf79');
  label('Commemorative game award', 795, 24, '#a4b1ca');
  const a = document.createElement('a');
  a.href = c.toDataURL();
  a.download = 'Redline-Certificate.png';
  a.click();
}

function RoleAwards({ standings }: { standings: Standing[] }) {
  const categories = [
    ['RACER', 'DRIVING', 'Driving'],
    ['ENGINEER', 'CODING', 'Coding'],
    ['DECEIVER', 'DECEPTION', 'Deception'],
    ['CAPTAIN', 'CAPTAIN_STRATEGY', 'Strategy'],
  ] as const;
  return (
    <section className="crew-awards">
      <strong>Role honours</strong>
      {categories.map(([role, category, title]) => {
        const high = Math.max(0, ...standings.map((s) => s.byCategory[category] ?? 0));
        if (!high) return null;
        const best = standings.find((s) => s.byCategory[category] === high)!;
        return (
          <div key={role}>
            {title} · <b>{best.roleMembers?.[role] ?? role}</b> / {best.name} · {high}
          </div>
        );
      })}
      <small>Highest squad score in each category. Overall rank breaks ties.</small>
    </section>
  );
}
