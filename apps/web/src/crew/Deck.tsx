import { useRef, useEffect, useState, useMemo } from 'react';
import {
  ROLES,
  OPS,
  MODES,
  MODE_LIST,
  ITEMS,
  STORE,
  SETUP,
  SETUP_PARTS,
  CALLS,
  formatClock,
  type ClientMessage,
  type CrewView,
  type Order,
  type Role,
  type NetCar,
  type WorldMap,
  type WorldState,
} from '@redline/shared';
import { drawMap } from '../game/minimap';
import { routePlanner } from './route';
import { Radio, type Receiver } from './Radio';
import './deck.css';

type OrderFn = (kind: Order['kind'], value: string, round?: number) => void;
type Props = {
  role: Role;
  v: CrewView;
  car?: NetCar;
  map: WorldMap;
  world: WorldState | null;
  live: boolean;
  elapsed: number;
  rx: Receiver;
  send: (m: ClientMessage) => void;
  notice: string;
};
const pretty = (r: string) => r[0] + r.slice(1).toLowerCase();
const time = (s: number) => (s ? ' · ' + s + 's' : '');
function Relay({ v, role, act }: { v: CrewView; role: Role; act: OrderFn }) {
  const t = v.task!;
  const op = OPS[t.id % OPS.length]!;
  const [digits, setDigits] = useState('');
  const ready = t.ready.includes(role);
  return (
    <section className="cr-relay" data-testid="relay">
      <div className="cr-head">
        <small>Relay {String(t.id + 1).padStart(2, '0')} · +20 cr</small>
        <b>{t.done ? 'Complete' : t.left + 's'}</b>
      </div>
      <h3>{op.title}</h3>
      <div className="cr-row">
        {ROLES.map((x) => (
          <small key={x} className={t.ready.includes(x) ? 'cr-ok' : ''}>
            {t.ready.includes(x) ? '✓ ' : '○ '}
            {pretty(x)}
          </small>
        ))}
      </div>
      {!t.done && !ready && (
        <>
          {role === 'ENGINEER' && (
            <p>
              Select <b>{op.mode}</b> for this diagnostic.
            </p>
          )}
          {role === 'RACER' && (
            <p>
              {op.goal} · {op.speed}–{op.max} km/h · {t.drive}/5 s
            </p>
          )}
          <p>{t.prompt}</p>
          {role === 'CAPTAIN' ? (
            <div className="cr-row">
              <b className="cr-key">{t.relayed}</b>
              <input
                value={digits}
                inputMode="numeric"
                aria-label="Relay code"
                placeholder="Code"
                maxLength={2}
                onChange={(e) => setDigits(e.target.value.replace(/\D/g, ''))}
              />
              <button disabled={digits.length !== 2} onClick={() => act('answer', digits, t.id)}>
                Dispatch
              </button>
            </div>
          ) : (
            <div className="cr-row">
              {t.choices.map((x) => (
                <button key={x} onClick={() => act('answer', x, t.id)}>
                  {x}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {t.key && !t.done && (
        <div className="cr-row">
          <b>Key {t.key}</b>
          <button onClick={() => act('relay', '', t.id)}>Send to Captain</button>
        </div>
      )}
      {ready && !t.key && !t.done && <p>Leg complete · waiting for crew</p>}
      {t.done && <p className="cr-ok">All four linked. Next relay in {t.left}s.</p>}
    </section>
  );
}
function Navigation({
  car,
  map,
  world,
  v,
  act,
}: {
  car: NetCar;
  map: WorldMap;
  world: WorldState | null;
  v: CrewView;
  act: OrderFn;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(true);
  const planner = useMemo(() => routePlanner(map), [map]);
  const routes = (['Quick', 'Short', 'Safe', 'Station'] as const).map((id) => ({ id, route: planner(car, id, world, v.roads) }));
  const nav = routes.find((x) => x.id === v.course)?.route;
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const points = nav?.points ?? [];
    drawMap(
      ctx,
      map.net,
      [
        ...map.stations.map((s) => ({ id: s.id, x: s.x, z: s.z, heading: 0, color: '#48e9ad' })),
        { id: car.id, x: car.x, z: car.z, heading: car.h, me: true },
      ],
      {
        route: points,
        marks: map.courses[car.cs]?.checkpoints.map((p, i) => ({ ...p, next: i === car.cp })),
        dpr: 2,
        target: points.at(-1),
      },
    );
    if (zoom) {
      const { width: w, height: h } = ctx.canvas;
      const px = (x: number) => w / 2 + (x - car.x) * 0.65,
        pz = (z: number) => h / 2 - (z - car.z) * 0.65;
      ctx.fillStyle = '#0a111d';
      ctx.fillRect(0, 0, w, h);
      const closed = new Set(world?.closures.flatMap((c) => c.edges));
      const queue = new Map(v.roads?.slow);
      for (const e of map.net.edges) {
        const a = map.net.nodes[e.a]!,
          b = map.net.nodes[e.b]!;
        if (Math.abs(a.x - car.x) > 650 + e.length || Math.abs(a.z - car.z) > 400 + e.length) continue;
        ctx.strokeStyle = closed.has(e.id) ? '#ff5069' : queue.has(e.id) ? (queue.get(e.id)! < 0.3 ? '#e8682f' : '#d9a62e') : '#334058';
        ctx.lineWidth = e.halfWidth;
        ctx.beginPath();
        ctx.moveTo(px(a.x), pz(a.z));
        ctx.lineTo(px(b.x), pz(b.z));
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(w / 2, h / 2);
      for (const p of points) ctx.lineTo(px(p.x), pz(p.z));
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#48dcff';
      ctx.stroke();
      ctx.fillStyle = '#60edac';
      ctx.font = 'bold 24px system-ui';
      for (const s of map.stations) ctx.fillText('PIT', px(s.x), pz(s.z));
      const dest = points.at(-1);
      if (dest) {
        ctx.fillStyle = '#ffd458';
        ctx.fillText(nav?.label ?? '', px(dest.x), pz(dest.z));
      }
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.rotate(car.h);
      ctx.fillStyle = 'white';
      ctx.beginPath();
      ctx.moveTo(0, -20);
      ctx.lineTo(12, 12);
      ctx.lineTo(0, 6);
      ctx.lineTo(-12, 12);
      ctx.fill();
      ctx.restore();
    }
  }, [car, map, v.course, v.roads, zoom, world]);
  return (
    <>
      <div className="cr-head">
        <small>Route desk · north up</small>
        <button onClick={() => setZoom(!zoom)}>{zoom ? 'Full city' : 'Nearby'}</button>
      </div>
      <canvas ref={ref} width={720} height={380} aria-label="Live road map" />
      <h3>{nav ? nav.cue + ' · ' + nav.label : 'No clear route · return to an open road'}</h3>
      <div className="cr-row">
        {routes.map(({ id, route: r }) => (
          <button key={id} aria-pressed={id === v.course} disabled={!r} onClick={() => act('route', id)}>
            {id}
            <small>{r ? (r.metres / 1000).toFixed(1) + ' km · ~' + r.minutes + 'm · ' + r.fuel + '%' : 'Closed'}</small>
            {r && (r.queues > 0 || r.water > 0) && (
              <small>{[r.queues && r.queues + ' slow', r.water && r.water + ' flooded'].filter(Boolean).join(' · ')}</small>
            )}
          </button>
        ))}
      </div>
      {v.weather && (
        <p data-testid="weather">
          {v.weather.rain ? 'Heavy rain' : 'Dry'}
          {v.weather.changesIn != null && (v.weather.rain ? ' · clears in ' : ' · heavy rain in ') + formatClock(v.weather.changesIn * 1000)}
          {v.weather.rain && ' · stopping takes about 30% longer. Ask the Engineer for Wet mode and 38 psi.'}
        </p>
      )}
      <p>
        Quick follows live traffic. Short saves distance. Safe goes around queues, broken road and flooding. Orange roads are
        slow right now. Select a checkpoint route again after refuelling. Estimates
        use road limits and base fuel rates.
      </p>
    </>
  );
}
function Intel({ v, act }: { v: CrewView; act: OrderFn }) {
  const p = v.packet;
  return (
    <>
      <div className="cr-head">
        <small>Signal verification</small>
        <b>{p ? Math.ceil(p.remaining / 1000) + 's' : 'Listening'}</b>
      </div>
      {p && (
        <>
          <h3>{p.text}</h3>
          <p>{p.check}</p>
          <div className="cr-row">
            {['True', 'False'].map((x) => (
              <button onClick={() => act('resolve', x, p.expires)} key={x}>
                {x === 'True' ? 'Verify' : 'Block'}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="cr-row">
        <button disabled={!!v.scan} onClick={() => act('scan', '')}>
          Scan{time(v.scan)}
        </button>
        <button disabled={!!v.shield || v.battery < 20 || !!v.lock} onClick={() => act('shield', '')}>
          Shield {time(v.shield) || '· 20 charge'}
        </button>
      </div>
      <div className="cr-intel">
        <svg viewBox="-100 -100 200 200" aria-label="Radar, heading up">
          {[30, 60, 90].map((a) => (
            <circle key={a} r={a} stroke="#355369" fill="none" />
          ))}
          <path d="M0 -90V90M-90 0H90" stroke="#355369" />
          <path d="M0 -10L7 7 0 4 -7 7Z" fill="white" />
          {v.radar.map((x) => {
            const d = Math.min(84, 16 + Math.sqrt(x.m) * 2);
            return (
              <g key={x.cid} transform={'translate(' + Math.sin(x.angle) * d + ' ' + -Math.cos(x.angle) * d + ')'}>
                <circle r="5" fill="#ff5575" />
                <text x="6" fill="white" fontSize="11">
                  {x.cid}
                </text>
              </g>
            );
          })}
        </svg>
        <div>
          {v.radar.length === 0 && <p>No rival squads yet. Verify incoming reports for credits.</p>}
          {v.radar.map((x) => (
            <button
              className="cr-contact"
              disabled={v.spoof > 0 || v.battery < 15}
              key={x.cid}
              onClick={() => act('spoof', String(x.cid))}
            >
              #{x.cid} {x.name} · {x.m} m
              {x.fuel != null && (
                <small>
                  Fuel {x.fuel}% · HP {x.health}
                </small>
              )}
            </button>
          ))}
        </div>
      </div>
      <p>
        Tap a contact to send a decoy · 15 charge{time(v.spoof)}. Scan reveals fuel and health for 12s. Shield blocks
        incoming reports for 30s. Correct checks earn 5 cr. Errors cost 10 charge.
      </p>
    </>
  );
}
function Workshop({ v, live, act }: { v: CrewView; live: boolean; act: OrderFn }) {
  const label = { tyres: 'Tyre pressure', gears: 'Gearing', ride: 'Suspension' };
  return (
    <div data-testid="workshop">
      <div className="cr-head">
        <small>Workshop</small>
        <b>{v.fitting ? 'Fitting · ' + v.fitting + 's' : 'Ready'}</b>
      </div>
      {SETUP_PARTS.map((part, i) => {
        const now = Number(v.setup[i]);
        return (
          <div key={part}>
            <small>
              {label[part]} · {SETUP[part][now]!.note}
            </small>
            <div className="cr-row">
              {SETUP[part].map((c, k) => (
                <button
                  key={c.name}
                  data-testid={'setup-' + part + '-' + k}
                  aria-pressed={k === now}
                  title={c.note}
                  disabled={!live || !!v.fitting}
                  onClick={() => act('setup', part + ':' + k)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
export function Deck({ role, v, car, map, world, live, elapsed, send, rx, notice }: Props) {
  const racer = role === 'RACER',
    t = v.task,
    op = t && OPS[t.id % OPS.length]!;
  const act: OrderFn = (kind, value, round) => send({ t: 'order', order: { kind, value, round } });
  const radio = (
    <>
      <div className="cr-row">
        {CALLS[role].map((x) => (
          <button key={x} disabled={!live} onClick={() => act('call', x)}>
            {x}
          </button>
        ))}
      </div>
      <Radio role={role} send={send} rx={rx} live={live} />
    </>
  );
  const info = (
    <div className="cr-flash" role="status">
      {[notice, v.broadcast && 'Host · ' + v.broadcast, v.call, v.note].filter(Boolean).join(' / ')}
    </div>
  );
  if (racer)
    return (
      <div className="crew cr-pilot">
        {info}
        <details>
          <summary>
            Radio · {v.mode} · {v.heat}°C
          </summary>
          {radio}
        </details>
        {t && op && !t.ready.includes(role) && (
          <span className="cr-pace">
            Relay · {op.speed}–{op.max} km/h · {t.drive}/5 s · {t.left}s
          </span>
        )}
      </div>
    );
  return (
    <article className="crew cr-deck" data-testid="crew-deck" data-role={role}>
      <div className="cr-head">
        <small>
          {pretty(role)} / {v.count} relays
        </small>
        <strong>
          {live ? formatClock(elapsed) : 'Standby'} · {v.credits} cr
        </strong>
      </div>
      {info}
      <div className="cr-stats">
        {[
          ['Speed', car ? Math.round(Math.hypot(car.vx, car.vz) * 3.6) : 0, 'km/h'],
          ['Fuel', Math.round(car?.f ?? 0), '%'],
          ['Coolant', v.heat, '°C'],
          ['Charge', v.battery, '%'],
          ['Health', Math.round(car?.hp ?? 0), '%'],
        ].map(([k, n, u]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>
              {n}
              <em>{u}</em>
            </strong>
            <i
              style={{
                width: Math.min(100, Number(n) / (k === 'Speed' ? 1.8 : k === 'Coolant' ? 1.25 : 1)) + '%',
                background: k === 'Coolant' && v.heat >= 99 ? '#ff715b' : undefined,
              }}
            />
          </div>
        ))}
      </div>
      {v.limited && <strong>Overheat · reduced torque until 88°C</strong>}
      {v.packet && role === 'CAPTAIN' && <p>Unverified · {v.packet.text}. Ask Intelligence before acting.</p>}
      <div className="cr-grid">
        <section>
          {elapsed < 3000000 && role === 'ENGINEER' && (
            <>
              <div className="cr-head">
                <small>Power allocation</small>
                <b>
                  {v.mode}
                  {time(v.lock)}
                </b>
              </div>
              <div className="cr-split">
                {MODES[v.mode].split.map((n, i) => (
                  <i key={i} style={{ width: n + '%' }} />
                ))}
              </div>
              <p>
                Drive / cooling / capacitor · {MODES[v.mode].split.join(' / ')}
                <br />
                {MODES[v.mode].note}
              </p>
              <div className="cr-row">
                {MODE_LIST.map((m) => (
                  <button
                    key={m}
                    data-testid={'mode-' + m}
                    aria-pressed={m === v.mode}
                    disabled={!live || v.limited || !!v.lock}
                    onClick={() => act('mode', m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <button disabled={!!v.fix || v.battery < 30 || (car?.hp ?? 100) >= 100} onClick={() => act('repair', '')}>
                Repair +10 HP · 30 charge{time(v.fix)}
              </button>
              <Workshop v={v} live={live} act={act} />
              <p>Sprint drains charge. Switch to Chill before 105°C. Eco recharges fastest. Wet gives extra grip.</p>
            </>
          )}
          {elapsed < 3000000 && role === 'DECEIVER' && <Intel v={v} act={act} />}
          {elapsed < 3000000 && role === 'CAPTAIN' && car && (
            <Navigation car={car} world={world} map={map} v={v} act={act} />
          )}
          {elapsed >= 3000000 && <h3>Gate assessment · open your role console below</h3>}
        </section>
        <div>
          {t ? (
            <Relay key={t.id} v={v} role={role} act={act} />
          ) : elapsed < 180000 ? (
            <p>First relay at 03:00. Check your radio with the crew.</p>
          ) : null}
          <details open>
            <summary>Squad radio</summary>
            {radio}
          </details>
          {role === 'CAPTAIN' && elapsed < 3000000 && (
            <details>
              <summary>Supply shop · {8 - v.purchased} orders left</summary>
              <div className="cr-row">
                {ITEMS.map((x) => (
                  <button
                    key={x}
                    disabled={v.credits < STORE[x].price || v.purchased >= 8}
                    onClick={() => act('buy', x, v.purchased)}
                  >
                    {x} · {STORE[x].price} cr<small>{STORE[x].detail}</small>
                  </button>
                ))}
              </div>
            </details>
          )}
          <details>
            <summary>Personal objectives · {v.awards.length}/3</summary>
            <p>Finish your relay leg to earn badges and 5 credits at each milestone.</p>
            {v.personal.map((x) => (
              <p key={x.title}>
                {x.title} · {x.value}/{x.goal} {x.value === x.goal ? '✓' : ''}
              </p>
            ))}
          </details>
        </div>
      </div>
    </article>
  );
}
