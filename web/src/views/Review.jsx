import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, H2, Notice, dateTime } from '../ui.jsx';
import Candidates from './Candidates.jsx';

// The caregiver's review queue: what Memora learned from the patient's words, waiting for a person to check it.
// This is the human in the loop. Confirmed things become memories Memora can use; rejected ones are forgotten and not suggested again.
// New names noticed in the diary are checked here too: keep them as a person, or say they are not a person at all.
function NewPeople({ pid, canAddPeople }) {
  const [list, setList] = useState([]);
  const [msg, setMsg] = useState(null);
  const [unknown, setUnknown] = useState(0);
  const load = useCallback(async () => {
    try { setList((await api.get(`/api/patients/${pid}/acquaintances`)).people.filter((p) => p.status === 'noticed' && !p.contact_id)); } catch { setList([]); }
    try { setUnknown((await api.get(`/api/patients/${pid}/vision/unknown`)).seen_today); } catch { setUnknown(0); }
  }, [pid]);
  useEffect(() => { load(); }, [load]);
  const act = async (p, verb) => {
    setMsg(null);
    try { await api.post(`/api/acquaintances/${p.id}/${verb}`); if (verb === 'promote') setMsg({ tone: 'sage', t: `${p.name} was added to People.` }); await load(); } catch (e) { setMsg({ tone: 'terra', t: e.message }); }
  };
  const stranger = unknown >= 3 && (
    <Card className="p-5 border-gold/50"><p className="font-display text-xl font-bold">Someone new in view</p>
      <p className="text-sm">The camera saw a face today, {unknown} times, that matches no one in People. If you know who it is, add them in People with their photo and their agreement, and Memora can recognise them next time. Nothing was saved from the camera.</p></Card>
  );
  if (!list.length) return stranger || null;
  return (
    <>
    {stranger}
    <Card className="p-5 border-gold/50">
      <p className="font-display text-xl font-bold">New people noticed ({list.length})</p>
      <p className="text-sm text-muted mb-3">Memora noticed these names in what the patient said or wrote. Keep each one as a person, or say it is not a person.</p>
      {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.t}</Notice></div>}
      <ul className="divide-y divide-line">
        {list.map((p) => (
          <li key={p.id} className="py-3 flex flex-wrap items-center gap-3">
            <div className="mr-auto min-w-[12rem]">
              <p className="font-semibold text-lg">{p.name}{p.relation_hint && <span className="ml-2 text-sm font-normal text-muted">{p.relation_hint}</span>}</p>
              {p.lines[0] && <p className="text-sm text-muted">“{p.lines[0].text}” · {dateTime(p.lines[0].ts)}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn kind="sage" onClick={() => act(p, 'confirm')}>Keep</Btn>
              {canAddPeople && <Btn kind="ghost" onClick={() => act(p, 'promote')}>Add to People</Btn>}
              <Btn kind="ghost" onClick={() => act(p, 'dismiss')}>Not a person</Btn>
            </div>
          </li>
        ))}
      </ul>
    </Card>
    </>
  );
}

export default function Review({ pid, me }) {
  const admin = me?.user?.role === 'admin';
  return (
    <div className="space-y-4">
      <H2 hint="Memora listens and writes down what it learns, but it never trusts it on its own. You check each one: confirm it, fix the wording, or reject it.">Review what Memora learned</H2>
      <NewPeople pid={pid} canAddPeople={admin} />
      <Candidates pid={pid} showEmpty canAddPeople={admin} />
    </div>
  );
}
