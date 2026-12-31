import {Deck} from '../crew/Deck';
import type {CrewView} from '@redline/shared';
import type {Receiver} from '../crew/Radio';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  formatClock,
  ROLES,
  ROLE_LABEL,
  type ClockState,
  type NetCar,
  type Role,
  type Roster,
  type ServerMessage,
  type SessionResponse,
  type WorldInfo,
  type SquadView,
  type WorldState,
  type ConvoyTimeline,
  type Standing,
} from '@redline/shared';
import { RoleConsole } from './RoleConsole';
import { StartPicker } from './StartPicker';
import { useWorldMap } from '../game/useWorldMap';
import type { WorldFeed } from '../game/RacerView';
import { api, HttpError } from '../lib/api';
import { navigate } from '../lib/router';
import { clearSession, loadSession, saveSession } from '../lib/session';
import { useWorldSocket } from '../lib/socket';
import { FullscreenButton, FullscreenPrompt } from '../Fullscreen';
import { Brand, ClockPanel, Qr, useLiveClock } from '../components';

// The 3D client is a separate chunk: lobby phones don't download Babylon until they need it.
const RacerView = lazy(() => import('../game/RacerView'));
const Finale = lazy(() => import('../game/Finale'));

export function Lobby() {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [clock, setClock] = useState<ClockState | null>(null);
  const [error, setError] = useState('');
  const [world, setWorld] = useState<WorldInfo | null>(null);
  const [squad, setSquad] = useState<SquadView | null>(null);
  const [worldState, setWorldState] = useState<WorldState | null>(null);
  const [timeline, setTimeline] = useState<ConvoyTimeline | null>(null);
  const [standings, setStandings] = useState<Standing[] | null>(null);
  const [telemetry, setTelemetry] = useState<{ car: NetCar; released: boolean } | null>(null);
  const [crew,setCrew]=useState<CrewView|null>(null);
  const [notice,notify]=useState('');
  const rx=useRef<Receiver['current']>(null);
  useEffect(()=>{if(notice){const t=setTimeout(()=>notify(''),3200);return ()=>clearTimeout(t)}},[notice]);
  const snapListeners = useRef(new Set<(s: WorldFeed) => void>());
  const subscribe = useCallback((fn: (s: WorldFeed) => void) => {
    snapListeners.current.add(fn);
    return () => void snapListeners.current.delete(fn);
  }, []);

  // Validate the stored session; fall back to the rejoin credential (same slot, new session).
  useEffect(() => {
    const s = loadSession();
    if (!s) return navigate('/', true);
    (async () => {
      try {
        const me = await api.me(s.sessionToken);
        setSession({ ...s, role: me.role, slot: me.slot });
        setRoster(me.roster);
        setClock(me.clock);
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) {
          try {
            const fresh = await api.rejoin(s.rejoinToken);
            saveSession(fresh);
            const me = await api.me(fresh.sessionToken);
            setSession(fresh);
            setRoster(me.roster);
            setClock(me.clock);
          } catch {
            clearSession();
            navigate('/', true);
          }
        } else setError('Cannot reach the game server. Retrying…');
      }
    })();
  }, []);

  const onMessage = useCallback((m: ServerMessage) => {
    if(m.t==='voice'){rx.current?.(m.from,m.packet);return}
    if(m.t==='crew'){setCrew(m.view);return}
    if(m.t==='notice'){notify(m.text);return}
    if (m.t === 'snap' || m.t === 'map') {
      for (const fn of snapListeners.current) fn(m);
      return;
    }
    if (m.t === 'welcome' && m.kind === 'player') {
      setRoster(m.roster);
      setClock(m.clock);
      setWorld(m.world);
    } else if (m.t === 'squad') setSquad(m.view);
    else if (m.t === 'world') setWorldState(m.state);
    else if (m.t === 'convoy') setTimeline(m.timeline);
    else if (m.t === 'championship') setStandings(m.standings);
    else if (m.t === 'car') setTelemetry({ car: m.car, released: m.released });
    else if (m.t === 'roster') setRoster(m.roster);
    else if (m.t === 'clock') setClock(m.clock);
  }, []);
  const worldMap = useWorldMap(world?.map);
  const { status, offset, send } = useWorldSocket(session ? { t: 'hello', sessionToken: session.sessionToken } : null, onMessage);
  const live = useLiveClock(clock, offset);

  const me = roster?.players.find((p) => p.playerId === session?.playerId);
  const isCaptain = me?.role === 'CAPTAIN';
  const preStart = clock?.status === 'REGISTRATION_OPEN';
  const joinUrl = roster ? `${location.origin}/join/${roster.joinCode}` : '';

  if (!session || !roster) {
    return (
      <main className="page narrow">
        <Brand small />
        <p className="muted">{error || 'Loading your squad…'}</p>
      </main>
    );
  }

  const inWorld = clock && ['COUNTDOWN', 'LIVE', 'PAUSED', 'FINISHED'].includes(clock.status);
  // Finale (55:00+): EVERY role watches the same convoy + reveal.
  if (timeline && world && worldMap) {
    return (
      <Suspense fallback={<main className="page narrow"><Brand small /><p className="muted">Loading the finale…</p></main>}>
        <Finale
          map={worldMap}
          seed={world.seed}
          clock={live}
          offset={offset}
          subscribe={subscribe}
          timeline={timeline}
          standings={standings}
          myTeamId={roster.teamId}
          accolades={crew?.awards} player={me?.displayName} playerRole={me?.role}
          onDownloadLetter={() => api.downloadLetter(session.sessionToken)}
        />
      </Suspense>
    );
  }

  const deck=inWorld&&me&&crew&&worldMap&&<Deck role={me.role} map={worldMap} world={worldState} v={crew} car={telemetry?.car}
    elapsed={live?.elapsedMs??0} send={send} rx={rx} live={live?.status==='LIVE'&&status==='open'} notice={notice}/>;
  if (inWorld && me?.role === 'RACER' && world && worldMap) {
    return (
      <Suspense fallback={<main className="page narrow"><Brand small /><p className="muted">Loading the world…</p></main>}>
        {deck}
        <RacerView course={crew?.course} roads={crew?.roads} teamId={roster.teamId} squadName={roster.name} seed={world.seed} clock={live} offset={offset} send={send} subscribe={subscribe} squad={squad} map={worldMap} world={worldState} token={session.sessionToken} />
      </Suspense>
    );
  }

  // Engineer with an open coding round: the console takes the screen; squad/lobby details fold away below.
  const engineerFocus = !!(inWorld && me?.role === 'ENGINEER' && squad?.challenges.some((c) => c.kind === 'coding' && c.status === 'open' && c.action === 'answer'));
  return (
    <main className={`page ${engineerFocus ? 'eng-page' : ''}`}>
      <header className="topbar">
        <Brand small />
        <span className={`conn conn-${status}`} title="Connection to the world server">{status === 'open' ? 'Connected' : status === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span>
        <FullscreenButton />
      </header>
      <FullscreenPrompt />
      {inWorld&&<nav className="crew-links"><a href="#crew">Crew desk</a><a href="#tasks">Role tasks · {squad?.challenges.filter(c=>c.status==='open').length??0} open</a><a href="#car">Squad</a></nav>}
      <div id="crew">{deck}</div>
      <div id="tasks"/>
      {inWorld && squad && session && !engineerFocus && <RoleConsole view={squad} token={session.sessionToken} elapsedMs={live?.elapsedMs ?? 0} world={worldState} />}
      {engineerFocus && squad && session && (
        <div className="eng-focus">
          <div className="eng-top">
            <span className="eyebrow">P2 · Engineer console · {roster.name}</span>
            <span className="mono eng-clock">{live ? formatClock(live.elapsedMs) : ''}</span>
          </div>
          <RoleConsole view={squad} token={session.sessionToken} elapsedMs={live?.elapsedMs ?? 0} world={worldState} />
        </div>
      )}
      <section id="car" className={`lobby-grid ${engineerFocus ? 'collapsed' : ''}`}>
        <div className="card">
          <div className="squad-head">
            <div>
              <div className="eyebrow">Squad</div>
              <h1 data-testid="squad-title">{roster.name}</h1>
            </div>
            <div className="code-chip" data-testid="squad-code" aria-label="Squad code">{roster.joinCode}</div>
          </div>
          <ul className="roster" data-testid="roster">
            {[1, 2, 3, 4].map((slot) => {
              const p = roster.players.find((x) => x.slot === slot);
              return (
                <li key={slot} className={p ? 'filled' : 'empty'} data-testid={`slot-${slot}`}>
                  <span className={`dot ${p?.connected ? 'on' : ''}`} />
                  <span className="slot-no">P{slot}</span>
                  <span className="slot-name">{p ? p.displayName : 'Waiting for player…'}</span>
                  {p && <span className={`role-tag role-${p.role.toLowerCase()}`}>{ROLE_LABEL[p.role].split(' — ')[1]}</span>}
                  {p?.playerId === session.playerId && <span className="you">you</span>}
                </li>
              );
            })}
          </ul>
          <div className="squad-status" data-testid="squad-status">
            {roster.full ? 'Squad complete — 4/4 ready' : `${roster.players.length}/4 players`}
          </div>
          {isCaptain && preStart && roster.players.length > 1 && <RoleEditor roster={roster} token={session.sessionToken} onSaved={setRoster} />}
          <StartPicker key={world?.map ?? 'map'} token={session.sessionToken} current={roster.startLocation} canEdit={!!isCaptain && preStart} />
        </div>
        <div className="card center">
          <ClockPanel clock={live} />
          {preStart && !roster.full && (
            <>
              <Qr value={joinUrl} size={180} label="Teammates scan to join" />
              <p className="hint">or enter code <b>{roster.joinCode}</b> at {location.host}</p>
            </>
          )}
          {me && (
            <p className="hint">
              You are <b>{ROLE_LABEL[me.role]}</b>.
              {me.role === 'RACER' ? ' You will drive the squad car.' : me.role === 'CAPTAIN' ? ' You lead navigation, fuel and combined submissions.' : me.role === 'ENGINEER' ? ' You will crack the coding challenges.' : ' You will bluff and detect bluffs.'}
            </p>
          )}
          {inWorld && telemetry && (
            <div className="telemetry" data-testid="telemetry">
              <div className="eyebrow">Squad car — live from the server</div>
              <div className="tele-grid">
                <span>Speed <b>{Math.round(Math.hypot(telemetry.car.vx, telemetry.car.vz) * 3.6)} km/h</b></span>
                <span>Fuel <b>{Math.round(telemetry.car.f)}%</b></span>
                <span>Health <b>{Math.round(telemetry.car.hp)}%</b></span>
                <span>Tyres <b>{Math.round(telemetry.car.tr)}%</b></span>
              </div>
              {!telemetry.released && <p className="hint">Cars release at 03:00.</p>}
            </div>
          )}

        </div>
      </section>
      <footer className="footer-credits">
        <a href="/credits">Credits &amp; map data: © OpenStreetMap contributors (ODbL)</a>
      </footer>

    </main>
  );
}

function RoleEditor({ roster, token, onSaved }: { roster: Roster; token: string; onSaved: (r: Roster) => void }) {
  const [draft, setDraft] = useState<Record<string, Role>>(() => Object.fromEntries(roster.players.map((p) => [p.playerId, p.role])));
  const [msg, setMsg] = useState('');
  useEffect(() => setDraft(Object.fromEntries(roster.players.map((p) => [p.playerId, p.role]))), [roster]);
  const changed = roster.players.filter((p) => draft[p.playerId] !== p.role);
  const dupes = new Set(Object.values(draft)).size !== Object.values(draft).length;

  async function save() {
    try {
      const r = await api.assignRoles(token, changed.map((p) => ({ playerId: p.playerId, role: draft[p.playerId]! })));
      onSaved(r.roster);
      setMsg('Roles updated');
    } catch (e) {
      setMsg(e instanceof HttpError ? e.message : 'Failed');
    }
  }

  return (
    <details className="role-editor">
      <summary>Captain: reassign roles</summary>
      {roster.players.map((p) => (
        <label key={p.playerId} className="role-row">
          <span>{p.displayName}</span>
          <select value={draft[p.playerId]} onChange={(e) => setDraft({ ...draft, [p.playerId]: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
      ))}
      {dupes && <div className="error">Each role can only be held once.</div>}
      <button className="btn" disabled={!changed.length || dupes} onClick={save}>
        Save roles
      </button>
      {msg && <span className="hint"> {msg}</span>}
    </details>
  );
}
