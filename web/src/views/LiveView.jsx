import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Notice, useAsync } from '../ui.jsx';
import { createTracker, cropFace, detectFaces, getStatus, loadDetector } from '../vision/faces.js';

// The live camera view: stands in for the smart glasses until they are connected. The phone camera looks; a small detector on the phone
// marks every face it sees. When a new face has stayed in view for a moment, a small crop of just that face is sent for recognition. If it
// is someone the patient knows, Memora does not announce them: it lets the patient try to place them, and only after the team's waiting time
// does a gentle nudge follow (that part lives in the Voice Diary). Nothing from the camera is kept. The team can also pretend someone has
// walked in, so the demo works with no camera and no AI service.
const RESEND_MS = 30000; // a face that stays in view is asked about again after this long
const FRAME_MS = 80; // about 12 looks a second

export default function LiveView({ pid, demo = false, onSeen }) {
  const status = useAsync(() => api.get(`/api/patients/${pid}/vision/status`), [pid]);
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const [faces, setFaces] = useState(0);
  const [diag, setDiag] = useState(null); // what the face marker is doing, so a phone that sees nothing can say why
  useEffect(() => { if (!on) return undefined; const t = setInterval(() => setDiag(getStatus()), 1000); return () => clearInterval(t); }, [on]);
  const video = useRef(null); const overlay = useRef(null); const stream = useRef(null); const raf = useRef(0);
  const tracker = useRef(createTracker()); const busy = useRef(false); const labels = useRef(new Map());
  const s = status.data;
  const canRecognise = Boolean(s?.ai_available && s?.enrolled > 0);

  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps
  function stop() { cancelAnimationFrame(raf.current); stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; tracker.current.reset(); labels.current.clear(); setOn(false); setFaces(0); }

  // Ask who a steady new face is. One at a time, and never the whole room: just the face.
  async function ask(track) {
    busy.current = true; tracker.current.mark(track.id, { sent: performance.now(), label: 'Recognising' });
    try {
      const out = await api.post(`/api/patients/${pid}/vision/seen`, { frame: cropFace(video.current, track.box) });
      onSeen?.(out);
      labels.current.set(track.id, out.recognised ? (out.person || 'Someone you know') : 'Not recognised');
    } catch (e) {
      labels.current.set(track.id, e.message.includes('no_reference') || e.message.includes('vision_not_available') ? 'Face seen' : 'Not recognised');
    } finally { busy.current = false; }
  }

  function frame() {
    raf.current = requestAnimationFrame(frame);
    const v = video.current; const c = overlay.current; if (!v || !c || !v.videoWidth) return;
    const now = performance.now(); if (frame.last && now - frame.last < FRAME_MS) return; frame.last = now;
    detectFaces(v, now).then((boxes) => {
      const tracks = tracker.current.update(boxes, now);
      const w = c.clientWidth; const h = c.clientHeight; if (c.width !== w) c.width = w; if (c.height !== h) c.height = h;
      const k = Math.max(w / v.videoWidth, h / v.videoHeight); // the video fills the frame (object-cover)
      const ox = (w - v.videoWidth * k) / 2; const oy = (h - v.videoHeight * k) / 2;
      const g = c.getContext('2d'); g.clearRect(0, 0, w, h); g.lineWidth = 3; g.font = '600 14px system-ui, sans-serif';
      for (const t of tracks) {
        const x = ox + t.box.x * k; const y = oy + t.box.y * k; const bw = t.box.w * k; const bh = t.box.h * k;
        const label = labels.current.get(t.id) || (t.steady ? 'Looking' : '');
        const known = label && !['Looking', 'Recognising', 'Not recognised', 'Face seen'].includes(label);
        g.strokeStyle = known ? '#FFD27A' : '#86D4A0'; g.beginPath(); g.roundRect?.(x, y, bw, bh, 10); if (!g.roundRect) g.rect(x, y, bw, bh); g.stroke();
        if (demo && label) { // the name shows only on the team's screen; the patient is never told who it is
          const tw = g.measureText(label).width + 14; g.fillStyle = known ? '#FFD27A' : '#86D4A0'; g.fillRect(x, y - 24, tw, 22); g.fillStyle = '#1b1a18'; g.fillText(label, x + 7, y - 8);
        }
        if (t.steady && !busy.current && (!t.sent || now - t.sent > RESEND_MS) && (canRecognise || demo)) { if (canRecognise) ask(t); else { tracker.current.mark(t.id, { sent: now }); labels.current.set(t.id, 'Face seen'); } }
      }
      setFaces((n) => (n === tracks.length ? n : tracks.length));
    }).catch((e) => { setErr((cur) => cur || `The face marker stopped: ${e.message}`); });
  }

  async function start() {
    setErr('');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 } }, audio: false });
    } catch { return setErr(demo ? 'No camera here. Use the buttons to pretend someone walks in.' : 'Please allow the camera for Memora, then try again.'); }
    setOn(true);
    requestAnimationFrame(async () => {
      if (!video.current) return;
      video.current.srcObject = stream.current; try { await video.current.play(); } catch { /* the user can tap the video */ }
      try { await loadDetector(); } catch { setErr('The face marker could not start on this phone. The camera still works.'); }
      raf.current = requestAnimationFrame(frame);
    });
  }

  async function pretend(id) {
    setErr('');
    try { onSeen?.(await api.post(`/api/patients/${pid}/vision/seen`, { simulate_contact_id: id })); } catch (e) { setErr(e.message); }
  }

  if (status.loading && !s) return null;
  if (!s) return null;
  if (!s.consent) {
    return demo
      ? <Card className="p-4"><p className="label">Live camera view</p><p className="text-sm text-muted">Not switched on for this patient. Switch on “Allow the live camera view” in onboarding (Sharing and consent).</p></Card>
      : <Card className="p-4 text-center"><p className="font-semibold">The camera view is not switched on</p><p className="text-sm text-muted">Please ask your family or the Memora team to switch it on.</p></Card>;
  }

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center gap-2"><p className="label !mb-0 mr-auto">Live camera view</p>{on && <Chip tone="terra">Camera on · {faces} face{faces === 1 ? '' : 's'}</Chip>}<Chip tone="gold">Stands in for the glasses</Chip></div>
      {on && (
        <div className="relative w-full overflow-hidden rounded-xl bg-black" style={{ height: 260 }}>
          <video ref={video} muted playsInline className="absolute inset-0 h-full w-full object-cover" aria-label="What the camera sees" />
          <canvas ref={overlay} className="absolute inset-0 h-full w-full pointer-events-none" aria-hidden="true" />
        </div>
      )}
      {on && diag && <p className="text-xs text-muted tabular-nums">Face marker: {diag.state}{diag.progress ? ` · downloading ${diag.progress}` : ''}{diag.engine ? ` (${diag.engine})` : ''} · {diag.looks} looks · last saw {diag.last} · {diag.ms} ms{diag.error ? ` · ${diag.error}` : ''}</p>}
      {err && <Notice tone="terra">{err}</Notice>}
      <div className="flex flex-wrap gap-2">{on ? <Btn kind="ghost" onClick={stop}>Stop looking</Btn> : <Btn onClick={start}>Look around</Btn>}</div>
      {!canRecognise && <p className="text-sm text-muted">{demo ? 'Faces are marked on the phone. Recognising who they are needs the AI service and photos of people who agreed; until then use the buttons below to pretend.' : 'Faces are marked on this phone. Recognising people is not set up yet.'}</p>}
      {demo && (
        <div>
          <p className="text-sm text-muted mb-2">Pretend someone walks in:</p>
          <div className="flex flex-wrap gap-2">
            {s.people.map((p) => <button key={p.id} type="button" onClick={() => pretend(p.id)} className="rounded-full border border-line bg-sand px-3 py-1 text-sm font-semibold text-muted hover:text-ink">{p.name} walks in</button>)}
          </div>
        </div>
      )}
      <p className="text-xs text-muted">Prototype: a camera and an AI model, not a safety system. Pictures are never kept.</p>
    </Card>
  );
}
