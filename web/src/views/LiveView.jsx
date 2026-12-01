import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Notice, useAsync } from '../ui.jsx';

// The live camera view: stands in for the smart glasses until they are connected. The phone camera looks, a frame is sent every few
// seconds, and if someone the patient knows comes into view, Memora does not announce them: it lets the patient try to place them.
// Only after the team's waiting time does a gentle nudge follow (that part lives in the Voice Diary). Nothing from a frame is kept.
// The team can also pretend someone has walked in, so the demo works with no camera and no AI service.
const EVERY_MS = 3000;

export default function LiveView({ pid, demo = false, onSeen }) {
  const status = useAsync(() => api.get(`/api/patients/${pid}/vision/status`), [pid]);
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const video = useRef(null); const stream = useRef(null); const timer = useRef(null); const busy = useRef(false);
  const s = status.data;

  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps
  function stop() { clearInterval(timer.current); stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setOn(false); }

  async function look() {
    if (busy.current || !video.current?.videoWidth) return;
    busy.current = true;
    try {
      const w = 320; const h = Math.round((video.current.videoHeight / video.current.videoWidth) * w);
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(video.current, 0, 0, w, h);
      onSeen?.(await api.post(`/api/patients/${pid}/vision/seen`, { frame: c.toDataURL('image/jpeg', 0.6) }));
    } catch (e) { if (['vision_not_available', 'no_reference_photos', 'camera_consent_required'].some((k) => e.message.includes(k) || e.message === k)) { setErr(e.message); stop(); } }
    finally { busy.current = false; }
  }

  async function start() {
    setErr('');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 640 } }, audio: false });
      setOn(true);
      requestAnimationFrame(() => { if (video.current) { video.current.srcObject = stream.current; video.current.play?.(); } });
      timer.current = setInterval(look, EVERY_MS);
    } catch { setErr(demo ? 'No camera here. Use the buttons to pretend someone walks in.' : 'Please allow the camera for Memora, then try again.'); }
  }

  async function pretend(id) {
    setErr('');
    try { onSeen?.(await api.post(`/api/patients/${pid}/vision/seen`, { simulate_contact_id: id })); } catch (e) { setErr(e.message); }
  }

  if (status.loading && !s) return null;
  if (!s) return null;
  if (!s.consent) return demo ? <Card className="p-4"><p className="label">Live camera view</p><p className="text-sm text-muted">Not switched on for this patient. Switch on “Allow the live camera view” in onboarding (Sharing and consent).</p></Card> : null;
  const canCamera = s.ai_available && s.enrolled > 0;
  if (!demo && !canCamera) return null; // the patient never sees a control that cannot work

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center gap-2"><p className="label !mb-0 mr-auto">Live camera view</p>{on && <Chip tone="terra">Camera on</Chip>}<Chip tone="gold">Stands in for the glasses</Chip></div>
      {on && <video ref={video} muted playsInline className="w-full max-h-56 rounded-xl bg-black object-cover" aria-label="What the camera sees" />}
      {err && <Notice tone="terra">{err}</Notice>}
      <div className="flex flex-wrap gap-2">
        {on ? <Btn kind="ghost" onClick={stop}>Stop looking</Btn> : (!demo || canCamera) && <Btn kind="ghost" onClick={start}>Look around</Btn>}
      </div>
      {demo && (
        <div>
          <p className="text-sm text-muted mb-2">{canCamera ? `${s.enrolled} person(s) with a photo can be recognised.` : 'No camera recognition here (it needs the AI service and photos of people who agreed).'} Or pretend:</p>
          <div className="flex flex-wrap gap-2">
            {s.people.map((p) => <button key={p.id} type="button" onClick={() => pretend(p.id)} className="rounded-full border border-line bg-sand px-3 py-1 text-sm font-semibold text-muted hover:text-ink">{p.name} walks in</button>)}
          </div>
        </div>
      )}
      <p className="text-xs text-muted">Prototype: a camera and an AI model, not a safety system. Pictures are never kept.</p>
    </Card>
  );
}
