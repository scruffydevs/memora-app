import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Notice, useAsync } from '../ui.jsx';
import VoiceSettings from './VoiceSettings.jsx';
import LiveView from './LiveView.jsx';
import { startLiveTranscript } from '../voice/live.js';

// The patient's Voice Diary: one big button. Tap, speak, and Memora answers out loud from what it knows, or writes down
// what you said. Recording stops by itself when you stop talking. Nothing else on the screen needs touching.
// In demo mode (the team's view, for the live video) a "Behind the scenes" panel shows what Memora is doing at each step,
// and the team can type instead of speak, so the demo still runs if the microphone or the speech service fails.
const PHASE = { idle: 'Tap to talk', listening: 'I am listening. Tap when you are done.', thinking: 'One moment…', speaking: 'Tap to stop' };
const MAX_MS = 30000; const SILENCE_MS = 1800; const LEVEL = 0.018;
const SCRIPT = [
  ['Ask about family', 'Who looks after me in the mornings?'],
  ['Trying to remember', 'I know that lady who brings jasmine on Fridays, what is her name?'],
  ['Ask for a hint', 'Please give me a hint'],
  ['Say the name', 'It is Sushila'],
  ['Speak of someone who has passed', 'When is Raghav coming home today?'],
  ['Tell Memora something', 'Meera brought filter coffee today and we listened to songs.'],
];

function Mic({ size = 72 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" stroke="none" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" />
    </svg>
  );
}

export default function VoiceDiary({ pid, name, greet = true, demo = false }) {
  const status = useAsync(() => api.get(`/api/patients/${pid}/voice/status`), [pid]);
  const [phase, setPhase] = useState('idle');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [err, setErr] = useState('');
  const [replay, setReplay] = useState(null); // a reply the phone would not play by itself
  const [steps, setSteps] = useState([]); // the team's view: what Memora did, newest first
  const [deadline, setDeadline] = useState(null); // when a recall nudge may come
  const [now, setNow] = useState(Date.now());
  const [typed, setTyped] = useState('');
  const [tuning, setTuning] = useState(false); // the patient choosing a voice and pace
  const [live, setLive] = useState(''); // their words as they speak, from the live transcript
  const liveConn = useRef(null); const liveWords = useRef({ committed: [], partial: '' });
  const rec = useRef(null); const stream = useRef(null); const timers = useRef([]); const audioEl = useRef(null); const ctx = useRef(null);
  const nudgeTimer = useRef(null); const busyRef = useRef(false);
  const [free, setFree] = useState(false); const [awake, setAwake] = useState(false); const [needWake, setNeedWake] = useState(true); // hands-free mode and its wake word
  const freeConn = useRef(null); const awakeUntil = useRef(0); const phaseRef = useRef('idle'); const needWakeRef = useRef(true);
  phaseRef.current = phase; needWakeRef.current = needWake;
  useEffect(() => () => { cleanup(); freeStop(); clearTimeout(nudgeTimer.current); audioEl.current?.pause(); window.speechSynthesis?.cancel(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!deadline) return undefined; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [deadline]);

  // Recall practice: while they are trying to remember someone, Memora waits. Only after the waiting time the team set, with no
  // answer, does it ask the server for one gentle nudge. The server keeps the clock, so asking early gets nothing.
  function scheduleNudge(seconds) {
    clearTimeout(nudgeTimer.current);
    setNow(Date.now()); setDeadline(Date.now() + seconds * 1000);
    nudgeTimer.current = setTimeout(async () => {
      if (busyRef.current) return scheduleNudge(3);
      try {
        const out = await api.post(`/api/patients/${pid}/voice/nudge`);
        setHeard(''); setReply(out.reply); note(out.trace);
        await speak(out);
        if (out.recall?.active && out.recall.wait_seconds) scheduleNudge(out.recall.wait_seconds + 1); else setDeadline(null);
      } catch (e) { if (e.message === 'too_soon') scheduleNudge(5); else setDeadline(null); /* anything else: the attempt is over */ }
    }, seconds * 1000);
  }

  const note = (lines) => { if (demo && lines?.length) setSteps((s) => [{ at: new Date().toLocaleTimeString(), lines }, ...s].slice(0, 8)); };

  // Someone the patient knows came into view (camera or, in the demo, pretended). Memora says nothing; the waiting time starts.
  const seen = (out) => { note(out.trace); if (out.recall?.started && out.recall.wait_seconds) scheduleNudge(out.recall.wait_seconds + 1); };

  // Say a reply: the recorded voice when there is one; in demo mode with no speech service, the device's own voice.
  async function speak(out) {
    if (out.audio) return play(out.audio);
    if (demo && window.speechSynthesis) { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(out.reply); u.rate = 0.92; window.speechSynthesis.speak(u); }
    setPhase('idle');
    return null;
  }

  function cleanup() {
    timers.current.forEach((t) => clearTimeout(t) || clearInterval(t)); timers.current = [];
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    ctx.current?.close().catch(() => {}); ctx.current = null;
    liveConn.current?.stop(); liveConn.current = null;
  }

  // Open the live transcript beside the recording. If it cannot start, the recorded clip is used exactly as before.
  async function openLive() {
    liveWords.current = { committed: [], partial: '' }; setLive('');
    if (!status.data?.available) return;
    try {
      const { token } = await api.post(`/api/patients/${pid}/voice/live-token`);
      if (!token || !stream.current) return;
      const show = () => setLive([...liveWords.current.committed, liveWords.current.partial].filter(Boolean).join(' '));
      liveConn.current = await startLiveTranscript(stream.current, token, {
        language: status.data?.language,
        onPartial: (t) => { liveWords.current.partial = t; show(); },
        onCommitted: (t) => { liveWords.current.committed.push(t); liveWords.current.partial = ''; show(); },
        onError: () => {},
      });
    } catch { /* the recorded clip is used instead */ }
  }

  async function start() {
    setErr(''); setReplay(null); clearTimeout(nudgeTimer.current); setDeadline(null); // they are talking again: no nudge while they try
    audioEl.current = audioEl.current || new Audio(); // made on the tap, so the phone lets the reply play later
    audioEl.current.pause();
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch { return setErr(demo ? 'No microphone here. Use the typed lines below.' : 'Please allow the microphone for Memora, then tap again.'); }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
    if (!window.MediaRecorder) { cleanup(); return setErr('This phone cannot record sound here.'); }
    const chunks = [];
    const r = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined);
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => { const blob = new Blob(chunks, { type: r.mimeType || mime || 'audio/webm' }); cleanup(); send(blob); };
    r.start(); rec.current = r; setPhase('listening'); void openLive();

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

  function stop() {
    if (rec.current && rec.current.state !== 'inactive') {
      setPhase('thinking'); const live = Boolean(liveConn.current); liveConn.current?.finish(); // let the live transcript finish the last phrase first
      setTimeout(() => { if (rec.current?.state !== 'inactive') rec.current.stop(); }, live ? 150 : 0);
    }
  }


  async function handle(out) {
    setHeard(out.heard); setReply(out.reply); note(out.trace);
    if (out.recall?.active && out.recall.wait_seconds) scheduleNudge(out.recall.wait_seconds + 2); else setDeadline(null);
    await speak(out);
  }

  async function send(blob) {
    setPhase('thinking');
    try {
      if (blob.size < 1500) { setPhase('idle'); return setErr('I did not hear anything. Tap and try again.'); }
      const audio = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(blob); });
      await handle(await api.post(`/api/patients/${pid}/voice/turn`, { audio }));
    } catch (e) { setPhase('idle'); setErr(e.message === 'could_not_hear' ? 'I could not hear that. Please try again.' : e.message); }
  }

  // The team types what the patient would say (the demo still works with no microphone or no speech service).
  async function sendText(text) {
    const t = text.trim(); if (!t) return;
    setErr(''); setReplay(null); clearTimeout(nudgeTimer.current); setDeadline(null); setPhase('thinking'); setTyped('');
    try { await handle(await api.post(`/api/patients/${pid}/voice/turn`, { text: t })); } catch (e) { setPhase('idle'); setErr(e.message); }
  }

  async function play(src) {
    const el = audioEl.current || new Audio(); audioEl.current = el;
    el.src = src; el.onended = () => setPhase('idle'); el.onerror = () => setPhase('idle');
    setPhase('speaking');
    try { await el.play(); } catch { setPhase('idle'); setReplay(src); }
  }

  // Hands-free: it keeps listening and answers whenever they speak, no tapping. With "Memora" as the wake word it stays asleep, ignoring everything
  // said without its name, and after a reply it stays awake for a short while so the conversation can go on. While it is speaking or thinking it
  // does not listen, so it never answers itself. Each phrase is cut at a pause and sent as a short clip.
  async function freeStart() {
    setErr(''); if (phaseRef.current !== 'idle' || freeConn.current) return;
    let m; try { m = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }); } catch { return setErr('Please allow the microphone, then try again.'); }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((x) => window.MediaRecorder?.isTypeSupported?.(x)) || '';
    const ac = new (window.AudioContext || window.webkitAudioContext)(); const an = ac.createAnalyser(); an.fftSize = 1024; ac.createMediaStreamSource(m).connect(an);
    const buf = new Float32Array(an.fftSize);
    let rec0 = null; let parts = []; let speaking = false; let began = 0; let lastVoice = 0; let noise = 0.01; let spoke = false; let paused = false;
    const begin = () => { const mine = []; parts = mine; spoke = false; speaking = false; rec0 = new MediaRecorder(m, mime ? { mimeType: mime } : undefined); rec0.ondataavailable = (e) => { if (e.data.size) mine.push(e.data); }; rec0.start(); };
    const drop = () => { const r = rec0; rec0 = null; if (r) { r.ondataavailable = null; if (r.state !== 'inactive') r.stop(); } };
    const cut = () => { // the phrase is over: send it, and start the next straight away
      const r = rec0; const mine = parts; rec0 = null; begin();
      r.onstop = () => { if (mine.length) sendFree(new Blob(mine, { type: r.mimeType || mime || 'audio/webm' })); };
      if (r.state !== 'inactive') r.stop();
    };
    begin(); setFree(true);
    const tick = setInterval(() => {
      const now = Date.now(); setAwake(now < awakeUntil.current);
      if (phaseRef.current !== 'idle') { if (!paused) { paused = true; drop(); } return; } // speaking or thinking: do not listen to itself
      if (paused) { paused = false; begin(); return; }
      an.getFloatTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]; const level = Math.sqrt(sum / buf.length);
      const loud = level > Math.max(0.025, noise * 3); const t = performance.now();
      if (!speaking) noise = noise * 0.95 + level * 0.05;
      if (loud) { lastVoice = t; if (!speaking) { speaking = true; began = t; } }
      if (speaking && t - began > 400) spoke = true;
      if (speaking && (t - lastVoice > 1000 || t - began > 20000)) { const long = t - began > 700; speaking = false; if (spoke && long) cut(); else { drop(); begin(); } }
    }, 100);
    freeConn.current = { stop: () => { clearInterval(tick); drop(); try { ac.close(); } catch { /* closed */ } m.getTracks().forEach((x) => x.stop()); } };
  }
  function freeStop() { freeConn.current?.stop(); freeConn.current = null; setFree(false); setAwake(false); awakeUntil.current = 0; }

  async function sendFree(blob) {
    if (blob.size < 1500) return;
    const asleep = needWakeRef.current && Date.now() > awakeUntil.current;
    try {
      const audio = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(blob); });
      if (!asleep) setPhase('thinking');
      const out = await api.post(`/api/patients/${pid}/voice/turn`, { audio, wake: asleep });
      if (out.ignored) { if (!asleep) setPhase('idle'); return; } // not meant for it
      awakeUntil.current = Date.now() + 25000; setAwake(true);
      setReplay(null); clearTimeout(nudgeTimer.current); setDeadline(null);
      await handle(out);
    } catch (e) { setPhase('idle'); if (e.message !== 'could_not_hear') setErr(e.message); }
  }

  busyRef.current = phase === 'listening' || phase === 'thinking';
  const tap = () => {
    if (free) freeStop();
    if (phase === 'idle') start();
    else if (phase === 'listening') stop();
    else if (phase === 'speaking') { audioEl.current?.pause(); window.speechSynthesis?.cancel(); setPhase('idle'); }
  };

  if (status.loading && !status.data) return <p className="text-muted text-center py-16">One moment…</p>;
  const s = status.data;
  const usable = s?.consent && (s?.available || (demo && s?.team_text));
  if (status.error || !usable) {
    return (
      <div className="max-w-lg mx-auto py-10">
        <Card className="p-8 text-center space-y-2">
          <div className="mx-auto text-muted w-fit"><Mic size={56} /></div>
          <p className="font-display text-2xl font-bold">Talking is not switched on yet</p>
          <p className="text-muted">{!s?.available && !(demo && s?.team_text) ? 'The voice service is not set up. Please ask the Memora team.' : 'Please ask your family or the Memora team to switch on the voice diary for you.'}</p>
        </Card>
      </div>
    );
  }

  const active = phase === 'listening';
  const left = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;
  const main = (
    <div className="flex flex-col items-center gap-6 py-6 min-w-0">
      {greet && <p className="font-display text-3xl font-bold text-center">{name || s.name ? `Hello, ${name || s.name}` : 'Hello'}</p>}
      <button type="button" onClick={tap} disabled={phase === 'thinking'} aria-label={PHASE[phase]}
        className={`relative flex h-48 w-48 items-center justify-center rounded-full text-white shadow-xl transition active:scale-95 ${active ? 'bg-sage' : 'bg-terra'} ${phase === 'thinking' ? 'opacity-70' : ''}`}>
        {active && <span className="absolute inset-0 rounded-full bg-sage/40 animate-ping" aria-hidden="true" />}
        <Mic size={84} />
      </button>
      <p className="text-xl font-semibold text-center" role="status" aria-live="polite">{PHASE[phase]}</p>
      {phase === 'listening' && live && <p className="text-2xl leading-snug text-center font-display">“{live}”</p>}
      {err && <Notice tone="terra">{err}</Notice>}
      <div className="flex flex-col items-center gap-2">
        <button type="button" onClick={free ? freeStop : freeStart} disabled={!free && phase !== 'idle'}
          className={`min-h-[52px] rounded-full border px-6 text-lg font-semibold ${free ? 'border-sage bg-sage text-white' : 'border-line bg-card hover:bg-sand'}`}>
          {free ? 'Stop hands-free' : 'Talk freely, hands-free'}
        </button>
        <label className="flex items-center gap-2 text-lg text-muted">
          <input type="checkbox" className="h-5 w-5" checked={needWake} onChange={(e) => setNeedWake(e.target.checked)} /> Wait for me to say “Memora”
        </label>
        {free && <p className="text-lg font-semibold text-sage" role="status" aria-live="polite">{needWake && !awake ? 'Say “Memora” to start.' : 'I am listening. Just talk.'}</p>}
      </div>
      {(heard || reply) && (
        <Card className="w-full p-6 space-y-3">
          {heard && <p className="text-muted"><span className="font-semibold">You said: </span>{heard}</p>}
          {reply && <p className="text-2xl leading-snug font-display">{reply}</p>}
          {replay && <button type="button" className="min-h-[44px] rounded-full border border-line bg-card px-5 font-semibold hover:bg-sand" onClick={() => { const r = replay; setReplay(null); play(r); }}>Tap to hear it</button>}
        </Card>
      )}
    </div>
  );
  if (!demo) {
    return (
      <div className="max-w-xl mx-auto">
        {main}
        <div className="pb-4"><LiveView pid={pid} onSeen={seen} /></div>
        <div className="pb-8 text-center">
          <button type="button" className="min-h-[48px] px-5 text-lg font-semibold text-terra hover:underline" onClick={() => setTuning((v) => !v)}>{tuning ? 'Close' : 'Change the voice'}</button>
          {tuning && <Card className="p-5 mt-3 text-left"><VoiceSettings pid={pid} compact /></Card>}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      <div>
        {main}
        <Card className="p-4 space-y-3">
          <p className="label">Type what the patient says (if the microphone or speech service fails)</p>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); sendText(typed); }}>
            <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type, then press Say" aria-label="What the patient says" />
            <Btn type="submit">Say</Btn>
          </form>
          <div className="flex flex-wrap gap-2">
            {SCRIPT.map(([label, line]) => <button key={label} type="button" title={line} onClick={() => sendText(line)} className="rounded-full border border-line bg-sand px-3 py-1 text-sm font-semibold text-muted hover:text-ink">{label}</button>)}
          </div>
        </Card>
        <div className="mt-4"><LiveView pid={pid} demo onSeen={seen} /></div>
      </div>
      <Card className="p-5 space-y-4 lg:sticky lg:top-4">
        <div className="flex items-center gap-2"><p className="font-display text-xl font-bold mr-auto">Behind the scenes</p><Chip tone="gold">Team view</Chip></div>
        {left !== null && (
          <div className="rounded-xl bg-tgold p-3">
            <p className="font-semibold">Recall practice: waiting before any nudge</p>
            <p className="text-3xl font-display font-bold tabular-nums">{left > 0 ? `${left}s` : 'Nudge now'}</p>
            <p className="text-sm text-muted">Set by the team. If they answer or ask for help first, the clock stops.</p>
          </div>
        )}
        {steps.length === 0 ? <p className="text-muted">Press the button, or use a line on the left, and each step Memora takes appears here.</p> : (
          <ol className="space-y-3">
            {steps.map((st, i) => (
              <li key={`${st.at}-${i}`} className={i === 0 ? '' : 'opacity-60'}>
                <p className="text-xs text-muted">{st.at}</p>
                <ul className="list-disc pl-5 space-y-0.5 text-sm">{st.lines.map((l, j) => <li key={j}>{l}</li>)}</ul>
              </li>
            ))}
          </ol>
        )}
        <p className="text-xs text-muted">Sample data only. Memora is supportive and never corrects the patient; the caregiver is told instead.</p>
      </Card>
    </div>
  );
}
