import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Card, Notice, useAsync } from '../ui.jsx';

// The patient's Voice Diary: one big button. Tap, speak, and Memora answers out loud from what it knows, or writes down
// what you said. Recording stops by itself when you stop talking. Nothing else on the screen needs touching.
const PHASE = { idle: 'Tap to talk', listening: 'I am listening. Tap when you are done.', thinking: 'One moment…', speaking: 'Tap to stop' };
const MAX_MS = 30000; const SILENCE_MS = 1800; const LEVEL = 0.018;

function Mic({ size = 72 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" stroke="none" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" />
    </svg>
  );
}

export default function VoiceDiary({ pid, name, greet = true }) {
  const status = useAsync(() => api.get(`/api/patients/${pid}/voice/status`), [pid]);
  const [phase, setPhase] = useState('idle');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [err, setErr] = useState('');
  const [replay, setReplay] = useState(null); // a reply the phone would not play by itself
  const rec = useRef(null); const stream = useRef(null); const timers = useRef([]); const audioEl = useRef(null); const ctx = useRef(null);
  const nudgeTimer = useRef(null); const busyRef = useRef(false);
  useEffect(() => () => { cleanup(); clearTimeout(nudgeTimer.current); audioEl.current?.pause(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Recall practice: while they are trying to remember someone, Memora waits. Only after the waiting time the team set, with no
  // answer, does it ask the server for one gentle nudge. The server keeps the clock, so asking early gets nothing.
  function scheduleNudge(seconds) {
    clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(async () => {
      if (busyRef.current) return scheduleNudge(3);
      try {
        const out = await api.post(`/api/patients/${pid}/voice/nudge`);
        setHeard(''); setReply(out.reply);
        if (out.audio) await play(out.audio);
        if (out.recall?.active && out.recall.wait_seconds) scheduleNudge(out.recall.wait_seconds + 1);
      } catch (e) { if (e.message === 'too_soon') scheduleNudge(5); /* anything else: the attempt is over */ }
    }, seconds * 1000);
  }

  function cleanup() {
    timers.current.forEach((t) => clearTimeout(t) || clearInterval(t)); timers.current = [];
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    ctx.current?.close().catch(() => {}); ctx.current = null;
  }

  async function start() {
    setErr(''); setReplay(null); clearTimeout(nudgeTimer.current); // they are talking again: no nudge while they try
    audioEl.current = audioEl.current || new Audio(); // made on the tap, so the phone lets the reply play later
    audioEl.current.pause();
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch { return setErr('Please allow the microphone for Memora, then tap again.'); }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
    if (!window.MediaRecorder) { cleanup(); return setErr('This phone cannot record sound here.'); }
    const chunks = [];
    const r = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined);
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => { const blob = new Blob(chunks, { type: r.mimeType || mime || 'audio/webm' }); cleanup(); send(blob); };
    r.start(); rec.current = r; setPhase('listening');

    // stop on its own: a pause after speaking, or the longest a turn can be
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)(); ctx.current = ac;
      const an = ac.createAnalyser(); an.fftSize = 1024; ac.createMediaStreamSource(stream.current).connect(an);
      const buf = new Uint8Array(an.fftSize); let spoke = false; let quietSince = Date.now();
      timers.current.push(setInterval(() => {
        an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2;
        if (Math.sqrt(sum / buf.length) > LEVEL) { spoke = true; quietSince = Date.now(); }
        else if (spoke && Date.now() - quietSince > SILENCE_MS) stop();
      }, 120));
    } catch { /* tapping to stop still works */ }
    timers.current.push(setTimeout(stop, MAX_MS));
  }

  function stop() { if (rec.current && rec.current.state !== 'inactive') { setPhase('thinking'); rec.current.stop(); } }

  async function send(blob) {
    setPhase('thinking');
    try {
      if (blob.size < 1500) { setPhase('idle'); return setErr('I did not hear anything. Tap and try again.'); }
      const audio = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(blob); });
      const out = await api.post(`/api/patients/${pid}/voice/turn`, { audio });
      setHeard(out.heard); setReply(out.reply);
      if (out.recall?.active && out.recall.wait_seconds) scheduleNudge(out.recall.wait_seconds + 2);
      if (out.audio) await play(out.audio); else setPhase('idle');
    } catch (e) { setPhase('idle'); setErr(e.message === 'could_not_hear' ? 'I could not hear that. Please try again.' : e.message); }
  }

  async function play(src) {
    const el = audioEl.current || new Audio(); audioEl.current = el;
    el.src = src; el.onended = () => setPhase('idle'); el.onerror = () => setPhase('idle');
    setPhase('speaking');
    try { await el.play(); } catch { setPhase('idle'); setReplay(src); }
  }

  busyRef.current = phase === 'listening' || phase === 'thinking';
  const tap = () => {
    if (phase === 'idle') start();
    else if (phase === 'listening') stop();
    else if (phase === 'speaking') { audioEl.current?.pause(); setPhase('idle'); }
  };

  if (status.loading && !status.data) return <p className="text-muted text-center py-16">One moment…</p>;
  const s = status.data;
  if (status.error || !s?.available || !s?.consent) {
    return (
      <div className="max-w-lg mx-auto py-10">
        <Card className="p-8 text-center space-y-2">
          <div className="mx-auto text-muted w-fit"><Mic size={56} /></div>
          <p className="font-display text-2xl font-bold">Talking is not switched on yet</p>
          <p className="text-muted">{!s?.available ? 'The voice service is not set up. Please ask the Memora team.' : 'Please ask your family or the Memora team to switch on the voice diary for you.'}</p>
        </Card>
      </div>
    );
  }

  const active = phase === 'listening';
  return (
    <div className="max-w-xl mx-auto flex flex-col items-center gap-6 py-6">
      {greet && <p className="font-display text-3xl font-bold text-center">{name || s.name ? `Hello, ${name || s.name}` : 'Hello'}</p>}
      <button type="button" onClick={tap} disabled={phase === 'thinking'} aria-label={PHASE[phase]}
        className={`relative flex h-48 w-48 items-center justify-center rounded-full text-white shadow-xl transition active:scale-95 ${active ? 'bg-sage' : 'bg-terra'} ${phase === 'thinking' ? 'opacity-70' : ''}`}>
        {active && <span className="absolute inset-0 rounded-full bg-sage/40 animate-ping" aria-hidden="true" />}
        <Mic size={84} />
      </button>
      <p className="text-xl font-semibold text-center" role="status" aria-live="polite">{PHASE[phase]}</p>
      {err && <Notice tone="terra">{err}</Notice>}
      {(heard || reply) && (
        <Card className="w-full p-6 space-y-3">
          {heard && <p className="text-muted"><span className="font-semibold">You said: </span>{heard}</p>}
          {reply && <p className="text-2xl leading-snug font-display">{reply}</p>}
          {replay && <button type="button" className="min-h-[44px] rounded-full border border-line bg-card px-5 font-semibold hover:bg-sand" onClick={() => { const r = replay; setReplay(null); play(r); }}>Tap to hear it</button>}
        </Card>
      )}
    </div>
  );
}
