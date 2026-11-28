import React, { useEffect, useRef, useState } from 'react';
import { api, fileToDataUrl } from '../api.js';
import { Btn, Chip, Notice, useAsync } from '../ui.jsx';
import { timeText } from '../../../shared/intake.js';
import { mapExtraction, medicinesSummary, scheduleText } from '../../../shared/extract-map.js';

// Helpers for the onboarding cards: a clock picker, the medicine list, and reading a doctor's document from a photo.
export const chipBtn = (on) => `min-h-[44px] rounded-full border px-4 py-2 font-semibold transition ${on ? 'bg-tterra text-terra border-terra' : 'bg-card text-ink border-line hover:bg-sand'}`;

// A time of day without typing: the phone's own clock picker, plus the usual times to tap.
export function TimeField({ f, value, onChange }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <input type="time" className="input !w-40" value={value || ''} onChange={(e) => onChange(e.target.value)} />
        {value && <span className="font-semibold">{timeText(value)}</span>}
        {value && <button type="button" className="text-sm font-semibold text-terra hover:underline" onClick={() => onChange('')}>Clear</button>}
      </div>
      <div className="flex flex-wrap gap-2">
        {(f.presets || []).map((p) => <button key={p} type="button" aria-pressed={value === p} className={chipBtn(value === p)} onClick={() => onChange(value === p ? '' : p)}>{timeText(p)}</button>)}
      </div>
    </div>
  );
}

const WHEN = [['morning', 'Morning'], ['afternoon', 'Afternoon'], ['evening', 'Evening'], ['night', 'Night'], ['as needed', 'Only if needed']];
const FOOD = [['before food', 'Before food'], ['after food', 'After food'], ['with food', 'With food']];

// The patient's medicines (the same list as the Medicines tab). Whenever it changes, a one-line summary goes back to the
// onboarding answer so the portfolio can use it.
export function MedicineList({ pid, version, onSummary }) {
  const { data, loading, reload } = useAsync(() => api.get(`/api/patients/${pid}/medicines`), [pid, version]);
  const [f, setF] = useState({ name: '', dose: '', when: [], food: '' });
  const [err, setErr] = useState('');
  const last = useRef(null);

  useEffect(() => {
    if (!data) return;
    const text = medicinesSummary(data);
    // An empty list on first load leaves any earlier typed notes alone; emptying the list later clears the summary.
    if (!data.length && last.current === null) { last.current = ''; return; }
    if (text !== last.current) { last.current = text; onSummary(text); }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (k, v) => setF((s) => ({ ...s, [k]: Array.isArray(s[k]) ? (s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v]) : (s[k] === v ? '' : v) }));
  const add = async () => {
    setErr('');
    if (!f.name.trim()) return setErr('Enter the medicine name.');
    try { await api.post(`/api/patients/${pid}/medicines`, { name: f.name.trim(), dose: f.dose.trim(), schedule: scheduleText({ when: f.when, food: f.food }) }); setF({ name: '', dose: '', when: [], food: '' }); reload(); }
    catch (e) { setErr(e.message); }
  };
  const del = async (m) => { await api.del(`/api/medicines/${m.id}`); reload(); };

  return (
    <div className="space-y-3">
      {loading && !data ? <p className="text-muted">Loading…</p> : data?.length ? (
        <ul className="divide-y divide-line rounded-xl border border-line bg-card">
          {data.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3">
              <div className="mr-auto"><p className="font-semibold">{m.name}{m.dose ? ` · ${m.dose}` : ''}</p><p className="text-sm text-muted">{m.schedule || 'No time set'}</p></div>
              <button type="button" className="min-h-[44px] px-2 text-sm font-semibold text-terra hover:underline" onClick={() => del(m)}>Remove</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No medicines yet. Add them below, or read them from a prescription above.</p>}

      <div className="rounded-xl border border-dashed border-line p-4 space-y-3">
        <p className="font-semibold">Add a medicine</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <input className="input" placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className="input" placeholder="Dose, for example 5 mg" value={f.dose} onChange={(e) => setF({ ...f, dose: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-2">{WHEN.map(([k, l]) => <button key={k} type="button" aria-pressed={f.when.includes(k)} className={chipBtn(f.when.includes(k))} onClick={() => toggle('when', k)}>{l}</button>)}</div>
        <div className="flex flex-wrap gap-2">{FOOD.map(([k, l]) => <button key={k} type="button" aria-pressed={f.food === k} className={chipBtn(f.food === k)} onClick={() => toggle('food', k)}>{l}</button>)}</div>
        {err && <Notice tone="terra">{err}</Notice>}
        <Btn kind="ghost" onClick={add}>Add medicine</Btn>
      </div>
    </div>
  );
}

// Take or choose a photo of a prescription, letter or report. The AI reads it; the team ticks what is right before anything is saved.
export function DocumentReader({ pid, ai, answers, onApply }) {
  const [pics, setPics] = useState([]);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [ex, setEx] = useState(null);
  const [on, setOn] = useState({});
  const pick = useRef(null);

  async function add(e) {
    const files = [...(e.target.files || [])]; e.target.value = '';
    try { const urls = await Promise.all(files.slice(0, 3 - pics.length).map((f) => fileToDataUrl(f, 1400))); setPics((p) => [...p, ...urls].slice(0, 3)); }
    catch (er) { setMsg({ tone: 'terra', t: er.message }); }
  }
  async function read() {
    setBusy(true); setMsg(null);
    try {
      const out = await api.post(`/api/patients/${pid}/intake/extract`, { images: pics, confirm: true });
      const e2 = out.extraction;
      const keys = { ...Object.fromEntries(e2.medicines.map((_, i) => [`med${i}`, true])), ...Object.fromEntries(e2.allergies.map((_, i) => [`all${i}`, true])), ...Object.fromEntries(e2.conditions.map((_, i) => [`con${i}`, true])), ...Object.fromEntries(e2.tests.map((_, i) => [`test${i}`, true])), dx: !!e2.diagnosis, doc: !!e2.doctor };
      setEx(e2); setOn(keys);
    } catch (er) {
      const m = er.message;
      setMsg({ tone: 'terra', t: m === 'nothing_read' ? 'Nothing could be read from that picture. Try a clearer, straighter photo.' : m === 'reader_failed' ? 'The reader could not be reached. Try again in a moment.' : m === 'ai_not_available' ? 'Reading documents needs the AI service, which is not set up on this server.' : m });
    } finally { setBusy(false); }
  }
  async function use() {
    const chosen = {
      medicines: ex.medicines.filter((_, i) => on[`med${i}`]), allergies: ex.allergies.filter((_, i) => on[`all${i}`]), conditions: ex.conditions.filter((_, i) => on[`con${i}`]),
      tests: ex.tests.filter((_, i) => on[`test${i}`]), diagnosis: on.dx ? ex.diagnosis : null, doctor: on.doc ? ex.doctor : null,
    };
    const mapped = mapExtraction(chosen, answers);
    setBusy(true);
    try { await onApply(mapped.answers, mapped.medicines); setMsg({ tone: 'sage', t: `Added: ${mapped.applied.join('; ') || 'nothing'}. Check it on this card, then press Next.` }); setEx(null); setPics([]); setAgree(false); }
    catch (er) { setMsg({ tone: 'terra', t: er.message }); } finally { setBusy(false); }
  }

  const Row = ({ k, children, quote }) => (
    <label className="flex items-start gap-3 py-2 cursor-pointer">
      <input type="checkbox" className="mt-1.5 h-5 w-5 accent-[var(--c-terra)]" checked={!!on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} />
      <span><span className="block">{children}</span><span className="block text-xs text-muted">Document says: “{quote}”</span></span>
    </label>
  );

  return (
    <div className="mb-6 rounded-xl border border-dashed border-terra/50 bg-tterra/40 p-4 sm:p-5 space-y-3">
      <div>
        <p className="font-display text-xl font-bold">Read it from a doctor's document</p>
        <p className="text-sm text-muted">Take or choose a photo of a prescription, doctor's letter or report. Memora reads it and fills in what it can. You check it against the document before anything is saved.</p>
      </div>
      {!ai?.available ? <Notice tone="gold">Reading documents needs the AI service, which is not set up on this server.</Notice> : !ex && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <input ref={pick} type="file" accept="image/*" multiple className="hidden" onChange={add} />
            <Btn kind="ghost" disabled={pics.length >= 3 || busy} onClick={() => pick.current?.click()}>{pics.length ? 'Add another page' : 'Take or choose a photo'}</Btn>
            {pics.map((p, i) => (
              <span key={i} className="relative inline-block">
                <img src={p} alt={`Page ${i + 1}`} className="h-16 w-16 rounded-lg border border-line object-cover" />
                <button type="button" aria-label={`Remove page ${i + 1}`} className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-ink text-white text-sm leading-none" onClick={() => setPics(pics.filter((_, j) => j !== i))}>×</button>
              </span>
            ))}
          </div>
          {pics.length > 0 && (
            <>
              <label className="flex items-start gap-3 text-sm cursor-pointer">
                <input type="checkbox" className="mt-1 h-5 w-5 accent-[var(--c-terra)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>This is a sample document, or the family agrees to it being read by an AI service. The picture is read once and is not saved. Names on a picture cannot be hidden.</span>
              </label>
              <Btn disabled={!agree || busy} onClick={read}>{busy ? 'Reading…' : 'Read the document'}</Btn>
            </>
          )}
        </>
      )}
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      {ex && (
        <div className="space-y-2">
          <Notice tone="gold">Read by AI from the picture{ex.notes ? ` (${ex.notes})` : ''}. Untick anything that is wrong or that the document does not say.</Notice>
          <div className="divide-y divide-line rounded-xl border border-line bg-card px-4">
            {ex.medicines.map((m, i) => <Row key={`m${i}`} k={`med${i}`} quote={m.source_text}><b>{m.name}</b>{m.dose ? ` · ${m.dose}` : ''}<span className="text-muted"> {scheduleText(m) ? `· ${scheduleText(m)}` : ''}</span> <Chip tone="sage">Medicine</Chip></Row>)}
            {ex.allergies.map((a, i) => <Row key={`a${i}`} k={`all${i}`} quote={a.source_text}><b>{a.text}</b> <Chip tone="terra">Allergy</Chip></Row>)}
            {ex.conditions.map((c, i) => <Row key={`c${i}`} k={`con${i}`} quote={c.source_text}><b>{c.text}</b> <Chip>Condition</Chip></Row>)}
            {ex.diagnosis && <Row k="dx" quote={ex.diagnosis.source_text}><b>{ex.diagnosis.type}</b>{ex.diagnosis.date ? ` · ${ex.diagnosis.date}` : ''} <Chip tone="gold">Diagnosis</Chip></Row>}
            {ex.doctor && <Row k="doc" quote={ex.doctor.source_text}><b>{[ex.doctor.name, ex.doctor.clinic].filter(Boolean).join(', ')}</b> <Chip>Doctor</Chip></Row>}
            {ex.tests.map((t, i) => <Row key={`t${i}`} k={`test${i}`} quote={t.source_text}><b>{t.text}</b> <Chip>Test</Chip></Row>)}
          </div>
          <div className="flex gap-3">
            <Btn disabled={busy} onClick={use}>{busy ? 'Adding…' : 'Use the ticked items'}</Btn>
            <Btn kind="ghost" disabled={busy} onClick={() => { setEx(null); setMsg(null); }}>Discard</Btn>
          </div>
        </div>
      )}
    </div>
  );
}
