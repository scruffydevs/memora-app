import React, { useRef, useState } from 'react';
import { api, fileToDataUrl } from '../api.js';
import { Btn, Card, Field, H2, Notice, useAsync } from '../ui.jsx';
import { scheduleText } from '../../../shared/extract-map.js';

function PrescriptionImport({ pid, onImported }) {
  const [text, setText] = useState('');
  const [pics, setPics] = useState([]);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [found, setFound] = useState(null);
  const [chosen, setChosen] = useState({});
  const picker = useRef(null);

  async function addPhoto(e) {
    const files = [...(e.target.files || [])]; e.target.value = '';
    try {
      const added = await Promise.all(files.slice(0, 3 - pics.length).map((f) => fileToDataUrl(f, 1400)));
      setPics((old) => [...old, ...added].slice(0, 3));
    }
    catch (er) { setMsg({ tone: 'terra', t: er.message }); }
  }
  async function read() {
    setBusy(true); setMsg(null);
    try {
      const out = await api.post(`/api/patients/${pid}/intake/extract`, { images: pics, text, confirm: true });
      setFound(out.extraction.medicines || []);
      setChosen(Object.fromEntries((out.extraction.medicines || []).map((_, i) => [i, true])));
    } catch (er) {
      const message = er.message === 'nothing_read' ? 'No clear medicines were found. Check the spelling or use a clearer prescription photo.' : er.message === 'ai_not_available' ? 'The document reader is not configured on this server yet.' : er.message;
      setMsg({ tone: 'terra', t: message });
    } finally { setBusy(false); }
  }
  async function addSelected() {
    const medicines = found.filter((_, i) => chosen[i]);
    if (!medicines.length) return setMsg({ tone: 'gold', t: 'Choose at least one medicine to add.' });
    setBusy(true); setMsg(null);
    try {
      for (const m of medicines) await api.post(`/api/patients/${pid}/medicines`, { name: m.name, dose: m.dose || '', schedule: scheduleText(m) });
      onImported(); setMsg({ tone: 'sage', t: `${medicines.length} medicine${medicines.length === 1 ? '' : 's'} added to the patient file.` }); setFound(null); setText(''); setPics([]); setAgree(false);
    } catch (er) { setMsg({ tone: 'terra', t: er.message }); } finally { setBusy(false); }
  }
  return (
    <Card className="p-6 border-dashed border-terra/50 bg-tterra/30 space-y-4">
      <div><H2>Import a prescription</H2><p className="text-sm text-muted">Paste a prescription or clinical note, or take a clear photo. Memora suggests the medicine name, dose and timing; review it once, then add the selected medicines.</p></div>
      {!found ? <>
        <Field label="Paste or write the prescription"><textarea className="input min-h-28" value={text} onChange={(e) => setText(e.target.value)} placeholder="Example: Donepezil 5 mg, one tablet at night after food" /></Field>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={picker} type="file" accept="image/*" multiple className="hidden" onChange={addPhoto} />
          <Btn kind="ghost" disabled={pics.length >= 3 || busy} onClick={() => picker.current?.click()}>{pics.length ? 'Add another photo' : 'Take or choose a prescription photo'}</Btn>
          {pics.map((p, i) => <span key={p} className="relative"><img src={p} alt={`Prescription page ${i + 1}`} className="h-16 w-16 rounded-lg border border-line object-cover" /><button type="button" aria-label={`Remove page ${i + 1}`} className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-ink text-white" onClick={() => setPics((all) => all.filter((_, n) => n !== i))}>×</button></span>)}
        </div>
        {(text.trim() || pics.length) && <label className="flex items-start gap-3 text-sm cursor-pointer"><input type="checkbox" className="mt-1 h-5 w-5 accent-[var(--c-terra)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>I have permission to use this prescription. I will check the extracted details against the original before adding them.</span></label>}
        <Btn disabled={!agree || busy || (!text.trim() && !pics.length)} onClick={read}>{busy ? 'Reading…' : 'Read and fill medicines'}</Btn>
      </> : <div className="space-y-3">
        <Notice tone="gold">Check each line against the prescription. Uncheck anything that is not correct before adding it.</Notice>
        <div className="divide-y divide-line rounded-xl border border-line bg-card px-4">
          {found.map((m, i) => <label key={`${m.name}-${i}`} className="flex items-start gap-3 py-3 cursor-pointer"><input type="checkbox" className="mt-1 h-5 w-5 accent-[var(--c-terra)]" checked={!!chosen[i]} onChange={(e) => setChosen({ ...chosen, [i]: e.target.checked })} /><span><b>{m.name}</b>{m.dose ? ` · ${m.dose}` : ''}{scheduleText(m) ? ` · ${scheduleText(m)}` : ''}<span className="block mt-1 text-xs text-muted">Read from: “{m.source_text}”</span></span></label>)}
        </div>
        <div className="flex flex-wrap gap-3"><Btn disabled={busy} onClick={addSelected}>{busy ? 'Adding…' : 'Add selected medicines'}</Btn><Btn kind="ghost" disabled={busy} onClick={() => { setFound(null); setMsg(null); }}>Start again</Btn></div>
      </div>}
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
    </Card>
  );
}

// Admin: the medicines a caregiver can pick when logging "before / after a medicine".
export default function Medicines({ pid }) {
  const { data, loading, error, reload } = useAsync(() => api.get(`/api/patients/${pid}/medicines`), [pid]);
  const [f, setF] = useState({ name: '', dose: '', schedule: '' });
  const [err, setErr] = useState('');
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const add = async () => {
    setErr('');
    if (!f.name.trim()) return setErr('Enter the medicine name.');
    try { await api.post(`/api/patients/${pid}/medicines`, f); setF({ name: '', dose: '', schedule: '' }); reload(); } catch (e) { setErr(e.message); }
  };
  const del = async (m) => { if (window.confirm(`Remove ${m.name}? Past observations keep their notes but lose the link to it.`)) { await api.del(`/api/medicines/${m.id}`); reload(); } };
  return (
    <div className="space-y-6 max-w-3xl">
      <PrescriptionImport pid={pid} onImported={reload} />
      <Card className="p-6">
        <H2 hint="Caregivers choose from this list when they log how someone was before or after a medicine.">Add a medicine</H2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Dose"><input className="input" value={f.dose} onChange={(e) => set('dose', e.target.value)} placeholder="e.g. 1 tablet" /></Field>
          <Field label="When"><input className="input" value={f.schedule} onChange={(e) => set('schedule', e.target.value)} placeholder="e.g. 8 pm daily" /></Field>
        </div>
        {err && <div className="mt-3"><Notice tone="terra">{err}</Notice></div>}
        <Btn className="mt-4" onClick={add}>Add medicine</Btn>
      </Card>
      {loading ? <p className="text-muted">Loading…</p> : error ? <Notice tone="terra">{error.message}</Notice> : !data.length ? <Card className="p-8 text-center text-muted">No medicines listed.</Card> : (
        <Card className="divide-y divide-line">
          {data.map((m) => (
            <div key={m.id} className="p-4 flex flex-wrap items-center gap-3">
              <div className="mr-auto"><p className="font-semibold">{m.name}</p><p className="text-sm text-muted">{[m.dose, m.schedule].filter(Boolean).join(' · ') || 'No dose or time set'}</p></div>
              <Btn kind="danger" onClick={() => del(m)}>Remove</Btn>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
