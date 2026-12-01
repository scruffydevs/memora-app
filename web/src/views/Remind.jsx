import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Field, H2, Notice, dateTime } from '../ui.jsx';

// The Remind tab: what the patient said, or what the smart glasses saw, that is worth finding again, sorted into where things are, things to
// remember, things to do and appointments. The newest place for each belonging is the answer; older places stay as history. Anyone can ask
// "where did I leave my glasses?" here, and the voice diary answers the same question out loud.
const SOURCE = { voice: 'You told me', typed: 'From a note', glasses: 'Seen by the glasses', team: 'Added by the team' };

function Item({ r, canEdit, onAct }) {
  return (
    <li className="py-3 flex flex-wrap items-start gap-3">
      <div className="mr-auto min-w-[12rem]">
        <p className="font-semibold text-lg leading-snug">{r.item}{r.place ? <span className="font-normal"> · {r.place}</span> : null}</p>
        {r.detail && <p className="text-sm">{r.detail}</p>}
        {r.when_text && <p className="text-sm text-muted">{r.when_text}</p>}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm"><Chip tone={r.source_kind === 'glasses' ? 'gold' : 'plain'}>{SOURCE[r.source_kind] || r.source_kind}</Chip>{r.by_ai && <Chip>Sorted by AI</Chip>}<span className="text-muted">{r.ago}</span></div>
        {r.earlier?.length > 0 && <p className="mt-1 text-xs text-muted">Earlier: {r.earlier.slice(0, 3).map((e) => `${e.place} (${dateTime(e.noted_at)})`).join(' · ')}</p>}
      </div>
      {canEdit && <div className="flex gap-2"><Btn kind="ghost" onClick={() => onAct(r, 'done')}>Done</Btn><Btn kind="ghost" onClick={() => onAct(r, 'dismiss')}>Not needed</Btn></div>}
    </li>
  );
}

const Section = ({ title, hint, list, canEdit, onAct }) => (list.length ? (
  <Card className="p-5"><p className="font-display text-xl font-bold">{title} <span className="text-muted text-base font-normal">({list.length})</span></p><p className="text-sm text-muted mb-1">{hint}</p>
    <ul className="divide-y divide-line">{list.map((r) => <Item key={r.id} r={r} canEdit={canEdit} onAct={onAct} />)}</ul></Card>
) : null);

export default function Remind({ pid, canEdit = false }) {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState(null);
  const [msg, setMsg] = useState(null);
  const [f, setF] = useState({ kind: 'belonging', item: '', place: '' });
  const [seen, setSeen] = useState({ item: '', place: '' });
  const load = useCallback(async () => { try { setData(await api.get(`/api/patients/${pid}/reminders`)); } catch (e) { setMsg({ tone: 'terra', t: e.message }); } }, [pid]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);

  const ask = async (e) => { e.preventDefault(); if (!q.trim()) return; try { setAnswer(await api.post(`/api/patients/${pid}/reminders/ask`, { question: q })); } catch (er) { setMsg({ tone: 'terra', t: er.message }); } };
  const act = async (r, verb) => { try { await api.post(`/api/reminders/${r.id}/${verb}`); load(); } catch (e) { setMsg({ tone: 'terra', t: e.message }); } };
  const add = async (e) => { e.preventDefault(); try { setData(await api.post(`/api/patients/${pid}/reminders`, f)); setF({ ...f, item: '', place: '' }); } catch (er) { setMsg({ tone: 'terra', t: er.message === 'item_and_kind_required' ? 'Say what it is.' : er.message }); } };
  const glasses = async (e) => { e.preventDefault(); try { setData(await api.post(`/api/patients/${pid}/reminders/seen`, seen)); setSeen({ item: '', place: '' }); setMsg({ tone: 'sage', t: 'Recorded as seen by the glasses.' }); } catch (er) { setMsg({ tone: 'terra', t: er.message === 'item_and_place_required' ? 'Say what was seen and where.' : er.message }); } };

  const empty = data && !data.belongings.length && !data.remember.length && !data.todo.length && !data.appointments.length;
  return (
    <div className="space-y-4">
      <H2 hint="What the patient said, or the smart glasses saw, worth finding again. Ask where something is, or look it up here.">Remind</H2>
      <Card className="p-5 space-y-3">
        <form className="flex gap-2" onSubmit={ask}>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Where did I leave my glasses?" aria-label="Ask where something is" />
          <Btn type="submit">Ask</Btn>
        </form>
        {answer && <p className={`text-2xl leading-snug font-display ${answer.found ? '' : 'text-muted'}`}>{answer.answer}</p>}
      </Card>
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      {data && (
        <>
          <Section title="Where things are" hint="The newest place for each thing." list={data.belongings} canEdit={canEdit} onAct={act} />
          <Section title="Things to remember" hint="Something they wanted to keep in mind." list={data.remember} canEdit={canEdit} onAct={act} />
          <Section title="To do" hint="Something they meant to do." list={data.todo} canEdit={canEdit} onAct={act} />
          <Section title="Appointments" hint="Something at a time." list={data.appointments} canEdit={canEdit} onAct={act} />
          {empty && <Card className="p-8 text-center text-muted">Nothing yet. When they say where they put something, for example “I left my glasses on the kitchen table”, or the glasses see it, it appears here.</Card>}
        </>
      )}
      {canEdit && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="p-5 space-y-3">
            <p className="font-display text-lg font-bold">Add one</p>
            <form className="space-y-3" onSubmit={add}>
              <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Kind"><option value="belonging">Where something is</option><option value="remember">Something to remember</option><option value="todo">Something to do</option><option value="appointment">An appointment</option></select>
              <Field label="What"><input className="input" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} placeholder="keys" /></Field>
              {f.kind === 'belonging' && <Field label="Where"><input className="input" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} placeholder="on the kitchen table" /></Field>}
              <Btn type="submit">Add</Btn>
            </form>
          </Card>
          <Card className="p-5 space-y-3">
            <p className="font-display text-lg font-bold">The glasses saw it</p>
            <p className="text-sm text-muted">Until the smart glasses are connected, this stands in for what they would report.</p>
            <form className="space-y-3" onSubmit={glasses}>
              <Field label="What"><input className="input" value={seen.item} onChange={(e) => setSeen({ ...seen, item: e.target.value })} placeholder="keys" /></Field>
              <Field label="Where"><input className="input" value={seen.place} onChange={(e) => setSeen({ ...seen, place: e.target.value })} placeholder="on the veranda chair" /></Field>
              <Btn type="submit" kind="ghost">Record it</Btn>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
