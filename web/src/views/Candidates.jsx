import React, { useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Notice, dateTime, useAsync } from '../ui.jsx';

// Statements the engine read from what people said or wrote. They are not memories until a person confirms them.
export default function Candidates({ pid, onChanged }) {
  const { data, loading, error, reload } = useAsync(() => api.get(`/api/patients/${pid}/memories/candidates`), [pid]);
  const [busy, setBusy] = useState(0);
  const [msg, setMsg] = useState(null);
  if (loading && !data) return null;
  if (error) return <Notice tone="terra">{error.message}</Notice>;
  if (!data?.length) return null;

  const act = async (c, verb) => {
    setBusy(c.id); setMsg(null);
    try { await api.post(`/api/memories/${c.id}/${verb}`); reload(); onChanged?.(); }
    catch (e) { setMsg({ tone: 'terra', t: e.message }); } finally { setBusy(0); }
  };

  return (
    <Card className="p-5 border-gold/50">
      <div className="mb-3">
        <p className="font-display text-xl font-bold">To review ({data.length})</p>
        <p className="text-sm text-muted">Memora read these from a diary entry. Nothing here is used in an answer until someone confirms it.</p>
      </div>
      {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.t}</Notice></div>}
      <ul className="divide-y divide-line">
        {data.map((c) => (
          <li key={c.id} className="py-3 flex flex-wrap items-start gap-3">
            <div className="mr-auto min-w-[14rem]">
              <p className="font-semibold">{c.text}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <Chip tone={c.speaker === 'patient' ? 'gold' : 'plain'}>{c.speaker === 'patient' ? 'Said by the patient' : 'From a note'}</Chip>
                <span className="text-muted">{dateTime(c.created_at)}</span>
              </div>
              {c.conflict_text && <p className="mt-1 text-sm text-terra">Conflicts with what we hold: “{c.conflict_text}”</p>}
              {c.replaces_text && <p className="mt-1 text-sm text-muted">Would replace: “{c.replaces_text}”</p>}
            </div>
            <div className="flex gap-2">
              <Btn kind="sage" disabled={busy === c.id} onClick={() => act(c, 'confirm')}>Confirm</Btn>
              <Btn kind="ghost" disabled={busy === c.id} onClick={() => act(c, 'reject')}>Reject</Btn>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
