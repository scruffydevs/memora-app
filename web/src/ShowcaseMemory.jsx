import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Btn, Card, Chip, Notice } from './ui.jsx';

// The memory engine at work, for the backend showcase: feed it something a person said, then ask for the context it would give an assistant.
const ACTION = {
  added: ['Added', 'sage'], candidate: ['Waiting for review', 'gold'], conflict: ['Conflicts, waiting for review', 'terra'],
  reinforced: ['Already known, strengthened', 'sage'], known: ['Already known', 'plain'], duplicate: ['Already waiting', 'plain'], rejected_before: ['Rejected before', 'plain'],
};

export function Teach({ pid }) {
  const [text, setText] = useState('');
  const [speaker, setSpeaker] = useState('patient');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState({});
  useEffect(() => { setRes(null); setErr(''); setDone({}); }, [pid]);

  async function run(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setErr(''); setRes(null); setDone({});
    try { setRes(await api.post(`/api/patients/${pid}/memories/ingest`, { text, speaker })); setText(''); }
    catch (er) { setErr(er.message); } finally { setBusy(false); }
  }
  async function review(item, verb) {
    try { await api.post(`/api/memories/${item.id}/${verb}`); setDone((d) => ({ ...d, [item.id]: verb === 'confirm' ? 'Confirmed' : 'Rejected' })); }
    catch (er) { setErr(er.message); }
  }

  return (
    <Card className="p-5 space-y-4">
      <div>
        <p className="font-display text-xl font-bold">Teach the memory engine</p>
        <p className="text-sm text-muted">Write something a person said or noted. The engine reads it into short statements, compares them with what it already knows, and adds, strengthens, or holds them for review. This saves a diary entry for the selected patient, so use a demo patient.</p>
      </div>
      <form className="space-y-3" onSubmit={run}>
        <textarea className="input min-h-[5rem]" value={text} onChange={(e) => setText(e.target.value)} placeholder="for example: Meera came on Sunday and we had tea in the garden" aria-label="What was said or noted" />
        <div className="flex flex-wrap items-center gap-2">
          {[['patient', 'Said by the patient'], ['caregiver', 'A caregiver’s note']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={speaker === k} onClick={() => setSpeaker(k)} className={`min-h-[44px] rounded-full border px-4 py-2 font-semibold ${speaker === k ? 'bg-tterra text-terra border-terra' : 'bg-card border-line text-ink hover:bg-sand'}`}>{l}</button>
          ))}
          <span className="flex-1" />
          <Btn type="submit" disabled={busy || !text.trim()}>{busy ? 'Reading…' : 'Add to memory'}</Btn>
        </div>
        <p className="text-xs text-muted">A patient’s words always wait for a person to confirm them. A caregiver’s note is added straight away.</p>
      </form>
      {err && <Notice tone="terra">{err}</Notice>}
      {res && (res.skipped
        ? <Notice tone="gold">Saved to the diary, but not read: {res.skipped === 'ai_off' ? 'the AI reader is not set up on this server.' : res.skipped === 'reader_failed' ? 'the reader could not be reached.' : 'the reply could not be understood.'}</Notice>
        : (
          <div className="space-y-2">
            <p className="text-sm text-muted">{res.items.length ? 'What the engine did:' : 'Nothing worth keeping in that.'}</p>
            {res.items.map((it, i) => {
              const [label, tone] = ACTION[it.action] || [it.action, 'plain'];
              return (
                <div key={i} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card px-4 py-3">
                  <span className="mr-auto">{it.text}</span>
                  <Chip tone={tone}>{done[it.id] || label}</Chip>
                  {(it.action === 'candidate' || it.action === 'conflict') && !done[it.id] && (
                    <span className="flex gap-2"><Btn kind="sage" onClick={() => review(it, 'confirm')}>Confirm</Btn><Btn kind="ghost" onClick={() => review(it, 'reject')}>Reject</Btn></span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </Card>
  );
}

const SAMPLES = ['calm', 'tea', 'daughter', 'afternoon'];

export function Search({ pid }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setRes(null); setErr(''); }, [pid]);

  async function run(text) {
    setBusy(true); setErr('');
    const t0 = performance.now();
    try { setRes({ ...(await api.get(`/api/patients/${pid}/memory-context?q=${encodeURIComponent(text)}&limit=8`)), ms: Math.round(performance.now() - t0) }); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  const Row = ({ m, always }) => (
    <div className="rounded-xl border border-line bg-card p-4">
      <div className="flex items-start gap-3"><p className="mr-auto">{m.text}</p>{m.score != null && <span className="font-display text-xl font-bold tabular-nums text-terra" title="Score: match × trust × recency × use × feedback">{m.score.toFixed(2)}</span>}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Chip tone="terra">{m.kind}</Chip><Chip>{`Tier ${m.tier}`}</Chip><Chip>{`${Math.round(m.confidence * 100)}% trusted`}</Chip>
        {m.why.map((w, i) => <Chip key={i} tone={always ? 'plain' : 'gold'}>{w}</Chip>)}
        {(m.sources || []).map((s, i) => <Chip key={`s${i}`} tone="sage">{`from ${String(s.table).replace(/_/g, ' ')}${s.note ? `: ${s.note}` : ''}`}</Chip>)}
      </div>
    </div>
  );

  return (
    <Card className="p-5 space-y-4">
      <div>
        <p className="font-display text-xl font-bold">Ask the memory engine</p>
        <p className="text-sm text-muted">Type a question. This is the context the engine would give an assistant: what matches, ranked by how well it fits, how much it is trusted, how recent it is, whether it has been useful, and what people said about it. Tier 0 memories are never included.</p>
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(q); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="for example: what helps when she is upset" aria-label="Question for the memory engine" />
        <Btn type="submit" disabled={busy}>{busy ? 'Searching…' : 'Search'}</Btn>
      </form>
      <div className="flex flex-wrap gap-2">{SAMPLES.map((s) => <button key={s} type="button" className="rounded-full border border-line bg-sand px-3 py-1 text-sm font-semibold text-muted hover:text-ink" onClick={() => { setQ(s); run(s); }}>{s}</button>)}</div>
      {err && <Notice tone="terra">{err}</Notice>}
      {res && (
        <div className="space-y-3">
          <p className="text-sm text-muted">{res.memories.length} of {res.matched} matching memor{res.matched === 1 ? 'y' : 'ies'} chosen in {res.ms} ms{res.words.length ? ` for ${res.words.map((w) => `“${w}”`).join(', ')}` : ''}{res.dropped ? `; ${res.dropped} left out to fit the limit` : ''}</p>
          {res.memories.length === 0 && <p className="text-sm">Nothing matches, so an assistant would say it does not know.</p>}
          {res.memories.map((m) => <Row key={m.id} m={m} />)}
          {res.essentials.length > 0 && <p className="text-sm font-semibold pt-1">Always included: how to talk with them</p>}
          {res.essentials.map((m) => <Row key={m.id} m={m} always />)}
        </div>
      )}
    </Card>
  );
}
