import { useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import { BALANCE, ROLES, ROLE_LABEL, normalizeJoinCode, type Role, type SquadPreview } from '@redline/shared';
import { api, HttpError } from '../lib/api';
import { navigate } from '../lib/router';
import { loadSession, saveSession } from '../lib/session';
import { IphoneTip } from '../Fullscreen';
import { enterFullscreen, exitFullscreen } from '../lib/fullscreen';
import { Brand } from '../components';

export function Home({ initialCode }: { initialCode: string }) {
  const [mode, setMode] = useState<'create' | 'join'>(initialCode ? 'join' : 'create');
  const [name, setName] = useState('');
  const [squadName, setSquadName] = useState('');
  const [code, setCode] = useState(initialCode);
  const [preview, setPreview] = useState<SquadPreview | null>(null);
  const [role, setRole] = useState<Role | ''>('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const existing = loadSession();
  const [practice,setPractice]=useState(false);
  useEffect(() => void exitFullscreen(), []); // back from a game: the menu is a normal page
  useEffect(()=>{void api.event().then(x=>{setPractice(!!x.practice)},()=>{})},[]);

  useEffect(() => {
    const norm = normalizeJoinCode(code);
    setPreview(null);
    if (!norm) return;
    let cancelled = false;
    api.preview(norm).then(
      (p) => {
        if (cancelled) return;
        setPreview(p);
        setRole((r) => (r && p.freeRoles.includes(r) ? r : (p.freeRoles[0] ?? '')));
        setError('');
      },
      (e: HttpError) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [code]);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    enterFullscreen(); // must stay ahead of the network call
    setBusy(true);
    setError('');
    try {
      const s =
        mode === 'create'
          ? await api.createSquad(squadName, name)
          : await api.join(normalizeJoinCode(code) ?? code, name, role as Role);
      saveSession(s);
      navigate('/lobby');
    } catch (e) {
      void exitFullscreen();
      setError(e instanceof HttpError ? e.message : 'Network error — check your connection');
    } finally {
      setBusy(false);
    }
  }

  /** Loading a new page would end fullscreen, so a plain tap switches screens in place. */
  function drive(ev: MouseEvent<HTMLElement>) {
    const link = (ev.target as Element).closest('a');
    if (!link || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    enterFullscreen();
    navigate(link.pathname + link.search);
  }

  return (
    <main className="page narrow">
      <Brand />
      <IphoneTip inline />
      <section className="drive-intro">
       <div className="eyebrow">01 / 04 · Racer</div>
       <h2>Take the wheel</h2>
       <p>Choose a start. Drag the wheel left or right, or switch to buttons.</p>
       <div className="city-drives" onClick={drive}><a className="btn" href="/test-drive?place=central&amp;color=c4122d">Central</a><a className="btn" href="/test-drive?place=marina&amp;color=ff9910">Marina</a><a className="btn" href="/test-drive?place=tidel&amp;color=2b7ded">TIDEL</a><a className="btn" href="/test-drive">OMR</a></div>
      </section>
      {practice&&<a href="/practice" className="btn wide" style={{display:'block',textAlign:'center'}}>Try all four roles on this computer →</a>}
      <div className="eyebrow" style={{margin:'18px 0 10px'}}>Multiplayer · Chennai → Siruseri / 60 min</div>
      {import.meta.env.PROD && !import.meta.env.VITE_LOCAL_PLAY && !import.meta.env.VITE_SERVER_URL && (
        <div className="card notice" data-testid="no-server-notice">
          <strong>Live multiplayer server is not connected to this deployment.</strong> Squads, lobby and the live race
          need the game server (VITE_SERVER_URL). For the 3D driving experience on this device, use the{' '}
          <a href="/benchmark">offline benchmark</a> or the <a href="/test-drive">offline test drive</a>.
        </div>
      )}
      {existing && (
        <button className="btn ghost wide" onClick={() => { enterFullscreen(); navigate('/lobby'); }} data-testid="resume-session">
          Return to my squad lobby
        </button>
      )}
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={mode === 'create'} className={mode === 'create' ? 'tab active' : 'tab'} onClick={() => setMode('create')}>
          Create squad
        </button>
        <button role="tab" aria-selected={mode === 'join'} className={mode === 'join' ? 'tab active' : 'tab'} onClick={() => setMode('join')}>
          Join with code
        </button>
      </div>
      <form className="card" onSubmit={submit}>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={BALANCE.displayNameMax} autoComplete="nickname" required data-testid="display-name" />
        </label>
        {mode === 'create' ? (
          <>
            <label>
              Squad name
              <input value={squadName} onChange={(e) => setSquadName(e.target.value)} maxLength={BALANCE.squadNameMax} required data-testid="squad-name" />
            </label>
            <p className="hint">You start as <b>P4 — Captain</b>. You can reassign roles in the lobby before the host starts.</p>
          </>
        ) : (
          <>
            <label>
              Squad code
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={8}
                className="code-input"
                autoCapitalize="characters"
                autoComplete="off"
                required
                data-testid="join-code"
              />
            </label>
            {preview && (
              <div className="preview" data-testid="squad-preview">
                <div>
                  Joining <b>{preview.name}</b>
                </div>
                {preview.full ? (
                  <div className="error">This squad is full.</div>
                ) : (
                  <fieldset className="roles">
                    <legend>Choose your role</legend>
                    {ROLES.map((r) => (
                      <label key={r} className={preview.freeRoles.includes(r) ? 'role-opt' : 'role-opt taken'}>
                        <input
                          type="radio"
                          name="role"
                          value={r}
                          disabled={!preview.freeRoles.includes(r)}
                          checked={role === r}
                          onChange={() => setRole(r)}
                          data-testid={`role-${r}`}
                        />
                        {ROLE_LABEL[r]}
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
            )}
          </>
        )}
        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn primary wide" disabled={busy || (mode === 'join' && (!preview || preview.full || !role))} data-testid="submit">
          {busy ? '…' : mode === 'create' ? 'Create squad' : 'Join squad'}
        </button>
      </form>
      <details className="card"><summary>How to play</summary><p>Each squad needs four phones or browser profiles. The Captain creates a squad and shares the code. The other players join as Racer, Engineer and Deceiver.</p><p>Pick a start. Use the first three minutes to check voice or quick calls. From minute three, complete relays for extra garage credits. Open Role tasks to earn championship points.</p><p>At 50 minutes, finish the gate challenges together. The convoy begins at 55 minutes.</p><a href="/practice">Read your role briefing</a></details>
      <div className="cr-row"><a href="/host">Host controls</a><a href="/projector">Projector</a><a href="/credits">Credits</a></div>
    </main>
  );
}
