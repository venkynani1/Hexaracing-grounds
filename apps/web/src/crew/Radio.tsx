import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { ROLES, type Role, type VoicePacket, type ClientMessage } from '@redline/shared';

export type Receiver = MutableRefObject<((from: Role, p: VoicePacket) => void) | null>;
type Peer = { pc: RTCPeerConnection; audio: HTMLAudioElement; queue: RTCIceCandidateInit[] };
type Props = { role: Role; send: (m: ClientMessage) => void; rx: Receiver; live: boolean };
// No microphone access on page load. Separate sender tracks make a private call audible
// only to the selected peer. The server only relays signalling inside this squad.
export function Radio({ role, send, rx, live }: Props) {
  const peers = useRef(new Map<Role, Peer>()),
    stream = useRef<MediaStream | null>(null);
  const [channel, select] = useState<Role | 'all'>('all');
  const [on, setOn] = useState(false),
    [active, talk] = useState(false),
    [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  function post(to: VoicePacket['to'], kind: VoicePacket['kind'], body = '') {
    send({ t: 'voice', packet: { to, kind, body } });
  }
  function drop(r: Role) {
    const p = peers.current.get(r);
    if (!p) return;
    peers.current.delete(r);
    p.pc.getSenders().forEach((x) => x.track?.stop());
    p.audio.srcObject = null;
    p.pc.close();
    setCount([...peers.current.values()].filter((x) => x.pc.connectionState === 'connected').length);
  }
  function hold(down: boolean) {
    talk(down);
    for (const [r, p] of peers.current)
      for (const x of p.pc.getSenders())
        if (x.track) x.track.enabled = down && live && (channel === 'all' || r === channel);
  }
  function close() {
    hold(false);
    if (stream.current) post('all', 'leave');
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    peers.current.forEach((_, r) => drop(r));
    setCount(0);
    setOn(false);
  }
  function make(from: Role) {
    drop(from);
    const urls = import.meta.env.VITE_STUN_URL as string | undefined;
    const pc = new RTCPeerConnection({ iceServers: urls ? [{ urls }] : [] });
    const audio = new Audio();
    audio.autoplay = true;
    const track = stream.current!.getAudioTracks()[0]!.clone();
    track.enabled = false;
    pc.addTrack(track, stream.current!);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete' && !pc.localDescription?.sdp.includes('a=candidate:')) {
        setError('No voice network found. Use quick calls.');
      }
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) post(from, 'ice', JSON.stringify(e.candidate));
    };
    pc.ontrack = (e) => {
      audio.srcObject = new MediaStream([e.track]);
      void audio.play().catch(() => setError('Tap to enable received audio'));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') setError('Voice link failed. Use quick calls.');
      setCount([...peers.current.values()].filter((p) => p.pc.connectionState === 'connected').length);
    };
    const p: Peer = { pc, audio, queue: [] };
    peers.current.set(from, p);
    return p;
  }
  async function receive(from: Role, m: VoicePacket) {
    if (!stream.current || !ROLES.includes(from) || from === role) return;
    try {
      if (m.kind === 'leave') {
        drop(from);
        return;
      }
      if (m.kind === 'join') {
        if (ROLES.indexOf(role) > ROLES.indexOf(from)) {
          post(from, 'join');
          return;
        }
        const { pc } = make(from);
        await pc.setLocalDescription(await pc.createOffer());
        post(from, 'offer', JSON.stringify(pc.localDescription));
        return;
      }
      const p = m.kind === 'offer' ? make(from) : peers.current.get(from);
      if (!p) return;
      const { pc, queue } = p;
      if (m.kind === 'ice') {
        const ice = JSON.parse(m.body);
        if (pc.remoteDescription) await pc.addIceCandidate(ice);
        else queue.push(ice);
        return;
      }
      await pc.setRemoteDescription(JSON.parse(m.body));
      for (const x of queue.splice(0)) await pc.addIceCandidate(x);
      if (m.kind === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        post(from, 'answer', JSON.stringify(pc.localDescription));
      }
    } catch {
      setError('Voice unavailable. Rejoin radio or use quick calls.');
    }
  }
  const enabled = useRef(live);
  enabled.current = live;
  async function open() {
    setError('');
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (!mounted.current || !enabled.current || stream.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      media.getTracks().forEach((t) => (t.enabled = false));
      stream.current = media;
      setOn(true);
      post('all', 'join');
    } catch {
      setError('Voice needs microphone permission and HTTPS or localhost. Quick calls still work.');
    }
  }
  useEffect(() => {
    mounted.current = true;
    rx.current = receive;
    const mute = () => hold(false);
    window.addEventListener('blur', mute);
    document.addEventListener('visibilitychange', mute);
    return () => {
      mounted.current = false;
      rx.current = null;
      close();
      window.removeEventListener('blur', mute);
      document.removeEventListener('visibilitychange', mute);
    };
  }, [role]);
  useEffect(() => {
    if (!live) close();
  }, [live]);
  return (
    <div className="cr-row">
      {on ? (
        <>
          <select
            aria-label="Radio channel"
            value={channel}
            onChange={(e) => {
              hold(false);
              select(e.target.value as Role | 'all');
            }}
          >
            <option value="all">Squad · {count}/3</option>
            {ROLES.filter((x) => x !== role).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <button
            className="cr-talk"
            aria-pressed={active}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              hold(true);
            }}
            onPointerUp={() => hold(false)}
            onLostPointerCapture={() => hold(false)}
            onPointerCancel={() => hold(false)}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') hold(true);
            }}
            onKeyUp={() => hold(false)}
            onBlur={() => hold(false)}
          >
            {active ? 'Talking' : 'Hold to talk'}
          </button>
          <button onClick={close}>Leave</button>
        </>
      ) : (
        <button disabled={!live} onClick={open}>
          Join voice
        </button>
      )}
      {error && (
        <button
          onClick={() => {
            setError('');
            peers.current.forEach((p) => void p.audio.play().catch(() => {}));
          }}
        >
          {error}
        </button>
      )}
    </div>
  );
}
