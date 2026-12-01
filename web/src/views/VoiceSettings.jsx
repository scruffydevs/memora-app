import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, H2, Notice, useAsync } from '../ui.jsx';

// How the voice sounds. The team and a connected caregiver can change everything; the patient can only choose a voice from a
// short list and how fast it speaks. "Hear it" plays a fixed friendly sentence with the settings as they are on screen.
const PACE = [['Slower', 0.8], ['A little slower', 0.9], ['Normal', 1.0], ['Faster', 1.1]];

export default function VoiceSettings({ pid, compact = false }) {
  const { data, reload } = useAsync(() => api.get(`/api/patients/${pid}/voice-settings`), [pid]);
  const [f, setF] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const audio = useRef(null);
  useEffect(() => { if (data) setF({ ...data.settings }); }, [data]);
  useEffect(() => () => audio.current?.pause(), []);
  if (!data || !f) return null;
  const patient = data.level === 'patient';
  const known = new Map();
  for (const v of [...data.presets, ...(data.library || [])]) if (!known.has(v.id)) known.set(v.id, v);
  if (!known.has(f.voice_id)) known.set(f.voice_id, { id: f.voice_id, name: f.voice_name || 'Custom voice', note: 'chosen earlier' });
  const set = (patch) => setF((s) => ({ ...s, ...patch }));

  const hear = async () => {
    setBusy(true); setMsg(null);
    try {
      const out = await api.post(`/api/patients/${pid}/voice-settings/preview`, { voice_id: f.voice_id, speed: f.speed, stability: f.stability, similarity: f.similarity, model_id: f.model_id });
      audio.current?.pause(); audio.current = new Audio(out.audio); await audio.current.play();
    } catch (e) { setMsg({ tone: 'terra', t: e.message === 'voice_not_available' || e.message.includes('not set up') ? 'The voice service is not set up yet, so there is nothing to play. Your choices are still saved.' : e.message }); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setMsg(null);
    try { await api.put(`/api/patients/${pid}/voice-settings`, { voice_id: f.voice_id, voice_name: known.get(f.voice_id)?.name, speed: f.speed, stability: f.stability, similarity: f.similarity, model_id: f.model_id }); reload(); setMsg({ tone: 'sage', t: 'Saved. The voice will sound like this from now on.' }); }
    catch (e) { setMsg({ tone: 'terra', t: e.message }); } finally { setBusy(false); }
  };
  const reset = async () => { setBusy(true); try { await api.del(`/api/patients/${pid}/voice-settings`); reload(); setMsg({ tone: 'sage', t: 'Back to the default voice.' }); } catch (e) { setMsg({ tone: 'terra', t: e.message }); } finally { setBusy(false); } };

  const pace = (
    <div>
      <span className="label">How fast it speaks</span>
      {patient || compact ? (
        <div className="flex flex-wrap gap-2">
          {PACE.map(([l, v]) => <button key={l} type="button" aria-pressed={Math.abs(f.speed - v) < 0.03} onClick={() => set({ speed: v })} className={`min-h-[48px] rounded-full border px-5 text-lg font-semibold ${Math.abs(f.speed - v) < 0.03 ? 'bg-terra text-white border-terra' : 'bg-card border-line hover:bg-sand'}`}>{l}</button>)}
        </div>
      ) : (
        <div className="flex items-center gap-3"><span className="text-sm text-muted">Slower</span><input type="range" min="0.7" max="1.2" step="0.05" value={f.speed} onChange={(e) => set({ speed: Number(e.target.value) })} className="flex-1" aria-label="Speed" /><span className="text-sm text-muted">Faster</span><span className="w-12 text-right tabular-nums font-semibold">{Number(f.speed).toFixed(2)}</span></div>
      )}
    </div>
  );

  const body = (
    <div className="space-y-5">
      <div>
        <span className="label">Voice</span>
        {patient ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {data.presets.map((v) => <button key={v.id} type="button" aria-pressed={f.voice_id === v.id} onClick={() => set({ voice_id: v.id, voice_name: v.name })} className={`rounded-xl border px-4 py-3 text-left ${f.voice_id === v.id ? 'border-terra bg-tterra' : 'border-line bg-card hover:bg-sand'}`}><span className="block text-lg font-semibold">{v.name}</span><span className="text-sm text-muted">{v.note}</span></button>)}
          </div>
        ) : (
          <>
            <select className="input" value={f.voice_id} onChange={(e) => set({ voice_id: e.target.value, voice_name: known.get(e.target.value)?.name })} aria-label="Voice">
              {[...known.values()].map((v) => <option key={v.id} value={v.id}>{v.name}{v.note ? `: ${v.note}` : ''}</option>)}
            </select>
            <p className="text-xs text-muted mt-1">{data.library ? 'These come from your ElevenLabs voice library.' : 'A short list of calm voices. Once the voice service is set up, your own library appears here too.'} Any voice ID can be pasted below.</p>
            <input className="input mt-2" placeholder="Or paste a voice ID from ElevenLabs" aria-label="Voice ID" onBlur={(e) => { const v = e.target.value.trim(); if (/^[A-Za-z0-9]{10,40}$/.test(v)) { set({ voice_id: v, voice_name: 'Custom voice' }); e.target.value = ''; } }} />
          </>
        )}
      </div>
      {pace}
      {!patient && !compact && (
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block"><span className="label">Steady or expressive</span>
            <div className="flex items-center gap-2"><span className="text-xs text-muted">Expressive</span><input type="range" min="0" max="1" step="0.05" value={f.stability} onChange={(e) => set({ stability: Number(e.target.value) })} className="flex-1" aria-label="Stability" /><span className="text-xs text-muted">Steady</span></div></label>
          <label className="block"><span className="label">How closely it keeps the voice</span>
            <div className="flex items-center gap-2"><span className="text-xs text-muted">Loose</span><input type="range" min="0" max="1" step="0.05" value={f.similarity} onChange={(e) => set({ similarity: Number(e.target.value) })} className="flex-1" aria-label="Similarity" /><span className="text-xs text-muted">Close</span></div></label>
          <label className="block sm:col-span-2"><span className="label">Speech model</span>
            <select className="input" value={f.model_id} onChange={(e) => set({ model_id: e.target.value })}>{data.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        </div>
      )}
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      {!data.speech_available && !patient && <p className="text-sm text-muted">The voice service is not set up on the server yet. Choices are saved and used once it is.</p>}
      <div className="flex flex-wrap gap-2">
        <Btn kind="ghost" disabled={busy} onClick={hear}>Hear it</Btn>
        <Btn disabled={busy} onClick={save}>Save</Btn>
        {!patient && data.settings.custom && <Btn kind="ghost" disabled={busy} onClick={reset}>Back to the default</Btn>}
      </div>
    </div>
  );
  if (compact) return body;
  return (
    <Card className="p-6 space-y-4">
      <H2 hint="How Memora sounds when it speaks. The team and connected caregivers can change all of this; the patient can choose a voice and how fast it speaks.">Voice</H2>
      {body}
    </Card>
  );
}
