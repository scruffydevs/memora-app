import React, { useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Notice, dateTime, useAsync } from '../ui.jsx';

// Statements the engine read from what people said or wrote. They are not memories until a person confirms them: a person is
// always the one who decides. Each one shows the words it was read from and a plain automatic check against them; a caregiver
// can fix the wording, ask an AI for a second opinion (advice only), then confirm or reject.
const VERDICT = { supported: ['sage', 'The AI agrees it matches'], partly: ['gold', 'The AI says it only partly matches'], not_supported: ['terra', 'The AI says it does not match'] };

function One({ c, busy, onConfirm, onReject, canAddPeople, onAddPerson }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(c.text);
  const [second, setSecond] = useState(null);
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    setAsking(true); setSecond(null);
    try { setSecond(await api.post(`/api/memories/${c.id}/ai-check`)); }
    catch (e) { setSecond({ error: e.message === 'ai_not_available' || e.message.includes('not set up') ? 'The AI check is not set up on the server yet. Your own check is all that is needed.' : e.message }); }
    finally { setAsking(false); }
  };
  return (
    <li className="py-4 space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-[14rem] flex-1">
          {edit
            ? <textarea className="input min-h-[5rem]" value={text} onChange={(e) => setText(e.target.value)} aria-label="Fix the wording" />
            : <p className="font-semibold text-lg leading-snug">{text}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <Chip tone={c.speaker === 'patient' ? 'gold' : 'plain'}>{c.speaker === 'patient' ? 'Said by the patient' : 'From a note'}</Chip>
            {c.check === 'supported' && <Chip tone="sage">Matches the words it was read from</Chip>}
            {c.check === 'unclear' && <Chip tone="terra">Check carefully: it may not match the words</Chip>}
            <span className="text-muted">{dateTime(c.created_at)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn kind="sage" disabled={busy} onClick={() => onConfirm(c, text !== c.text ? text : null)}>{text !== c.text ? 'Confirm with my wording' : 'Confirm'}</Btn>
          <Btn kind="ghost" disabled={busy} onClick={() => onReject(c)}>Reject</Btn>
        </div>
      </div>
      {c.source_text && <p className="rounded-lg bg-sand px-3 py-2 text-sm"><span className="font-semibold text-muted">Read from {c.source_kind === 'voice' ? 'their voice' : 'a note'}: </span>“{c.source_text}”</p>}
      {c.conflict_text && <p className="text-sm text-terra">Conflicts with what we hold: “{c.conflict_text}”</p>}
      {c.replaces_text && <p className="text-sm text-muted">Would replace: “{c.replaces_text}”</p>}
      {c.new_person && (
        <p className="text-sm text-muted">{c.new_person} is not in People yet. {canAddPeople ? <button type="button" className="font-semibold text-terra hover:underline" onClick={() => onAddPerson(c.new_person)}>Add {c.new_person} to People</button> : 'Ask the Memora team to add them, so they appear in the family web.'}</p>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className="font-semibold text-terra hover:underline" onClick={() => setEdit((v) => !v)}>{edit ? 'Done editing' : 'Fix the wording'}</button>
        <button type="button" className="font-semibold text-terra hover:underline disabled:opacity-60" disabled={asking} onClick={ask}>{asking ? 'Asking…' : 'Ask an AI for a second opinion'}</button>
        {second?.verdict && <Chip tone={VERDICT[second.verdict][0]}>{VERDICT[second.verdict][1]}</Chip>}
      </div>
      {second?.reason && <p className="text-sm text-muted">AI: {second.reason} <span className="text-xs">(Advice only. You decide.)</span></p>}
      {second?.error && <p className="text-sm text-muted">{second.error}</p>}
    </li>
  );
}

export default function Candidates({ pid, onChanged, showEmpty = false, canAddPeople = false }) {
  const { data, loading, error, reload } = useAsync(() => api.get(`/api/patients/${pid}/memories/candidates`), [pid]);
  const [busy, setBusy] = useState(0);
  const [msg, setMsg] = useState(null);
  if (loading && !data) return null;
  if (error) return <Notice tone="terra">{error.message}</Notice>;
  if (!data?.length) return showEmpty ? <Card className="p-8 text-center text-muted">Nothing is waiting. When the patient tells Memora something new, or a note is read, it appears here for you to check.</Card> : null;

  const done = async (c, fn) => {
    setBusy(c.id); setMsg(null);
    try { await fn(); reload(); onChanged?.(); } catch (e) { setMsg({ tone: 'terra', t: e.message }); } finally { setBusy(0); }
  };
  const confirm = (c, text) => done(c, () => api.post(`/api/memories/${c.id}/confirm`, text ? { text } : {}));
  const reject = (c) => done(c, () => api.post(`/api/memories/${c.id}/reject`));
  const addPerson = async (name) => {
    try { await api.post(`/api/patients/${pid}/contacts`, { name, relationship: 'Friend', circle: 'other' }); setMsg({ tone: 'sage', t: `${name} was added to People as a friend. Fix how they are related in the People tab.` }); reload(); }
    catch (e) { setMsg({ tone: 'terra', t: e.message }); }
  };

  return (
    <Card className="p-5 border-gold/50">
      <div className="mb-3">
        <p className="font-display text-xl font-bold">To review ({data.length})</p>
        <p className="text-sm text-muted">Memora read these from what the patient said or from a note. Nothing here is used in an answer until you confirm it.</p>
      </div>
      {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.t}</Notice></div>}
      <ul className="divide-y divide-line">
        {data.map((c) => <One key={c.id} c={c} busy={busy === c.id} onConfirm={confirm} onReject={reject} canAddPeople={canAddPeople} onAddPerson={addPerson} />)}
      </ul>
    </Card>
  );
}
