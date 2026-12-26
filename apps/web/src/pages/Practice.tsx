import { useState } from 'react';
import { ROLES, type SessionResponse } from '@redline/shared';
import { Brand } from '../components';
import { api } from '../lib/api';

const drills = [
  [
    'Racer',
    'Drag the wheel left or right, or tap Buttons. Hold Gas to move. Press Brake again when stopped to reverse. Keyboard controls are WASD or arrows, Shift for boost and Space for handbrake.',
  ],
  [
    'Engineer',
    'Pick the requested power mode. Solve the circuit question and send your key. Watch coolant above 99°C.',
  ],
  [
    'Deceiver',
    'Compare the gap in each signal pair. Report the odd pair and send the key. Verify or block other reports.',
  ],
  [
    'Captain',
    'Read the two keys in role order. Dispatch them, select a route, then call a turn. Check garage credits before buying.',
  ],
];
export function Practice() {
  const [key, setKey] = useState(''),
    [error, setError] = useState(''),
    [busy, wait] = useState(false);
  const [ready, setReady] = useState(false);
  async function launch() {
    wait(true);
    setError('');
    try {
      const event = await api.event();
      if (!event.practice) throw Error('Start the local practice launcher to use the four-seat simulator.');
      const ov = await api.host.overview(key);
      if (!ov.squadCount && ov.clock.status === 'REGISTRATION_OPEN') {
        const cap = await api.createSquad('Practice Crew', 'Captain');
        const seats: SessionResponse[] = [cap];
        for (const r of ROLES.slice(0, 3)) seats.push(await api.join(cap.joinCode, r, r));
        for (const s of seats) localStorage.setItem('lab.' + s.role, JSON.stringify(s));
        await api.host.start(key);
        await api.host.warp(key, 180001);
      } else {
        const seat = localStorage.getItem('lab.CAPTAIN');
        if (!seat || ov.squads[0]?.teamId !== JSON.parse(seat).teamId)
          throw Error('Restart the local launcher for a fresh practice event.');
      }
      sessionStorage.setItem('redline.hostkey', key);
      setReady(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <main className="page narrow">
      <Brand />
      <div className="eyebrow">Practice / one computer</div>
      <h1>Four seats, one car</h1>
      <p className="hint">
        Open each seat once in its own tab. Keep Racer in front when driving. The practice clock jumps to the first
        relay. Restart the launcher for a fresh run.
      </p>
      {!ready && (
        <div className="card">
          <label>
            Host key from your terminal
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <button className="btn primary wide" onClick={launch} disabled={busy || !key}>
            {busy ? 'Setting up…' : 'Open practice squad'}
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {drills.map(([name, help], i) => (
        <div className="card" key={name}>
          <div className="eyebrow">
            P{i + 1} / {name}
          </div>
          <p>{help}</p>
          {ready && (
            <a
              className="btn ghost"
              style={{ display: 'inline-block' }}
              href={'/lobby?seat=' + ROLES[i]}
              target="_blank"
              rel="noreferrer"
            >
              Open {name}
            </a>
          )}
        </div>
      ))}
      <a href="/">Back to registration</a>
    </main>
  );
}
