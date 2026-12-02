import React, { useEffect, useRef } from 'react';
import { api } from '../api.js';
import Snapshot from './Snapshot.jsx';
import { Btn, Card, Chip, H2, Notice, dateTime, useAsync } from '../ui.jsx';

// What the voice (ElevenLabs) and the camera have produced, and what each became in memory. Read only: the team and caregivers can look here,
// and anything that is only a suggestion still waits in Review for a person to decide.
const STATE = { active: ['sage', 'Memory'], candidate: ['gold', 'Waiting in Review'], superseded: ['plain', 'Replaced'], retracted: ['plain', 'Removed'] };
const State = ({ s }) => { const [tone, label] = STATE[s] || ['plain', s]; return <Chip tone={tone}>{label}</Chip>; };

export default function Captured({ pid }) {
  const d = useAsync(() => api.get(`/api/patients/${pid}/captured`), [pid]);
  const again = useRef(d.reload); again.current = d.reload;
  useEffect(() => { const t = setInterval(() => again.current(), 8000); return () => clearInterval(t); }, []);
  const x = d.data;
  if (!x) return <p className="text-muted">{d.error ? 'Could not load this.' : 'Loading…'}</p>;
  return (
    <div className="space-y-4">
      <H2 hint="Everything the spoken diary and the camera have produced for this patient, and what each one became. It refreshes by itself. The only picture ever kept is one small encrypted snapshot of a face that matched no one, held for a caregiver.">Captured by voice and camera</H2>

      <Card className="p-5">
        <p className="font-display text-xl font-bold">Questions and answers ({x.qa.length})</p>
        <p className="text-sm text-muted mb-3">What the patient asked, and what Memora answered. Kept apart from the notes below, and never saved as memories.</p>
        {!x.qa.length ? <p className="text-muted">No questions asked yet.</p> : (
          <ul className="divide-y divide-line">
            {x.qa.map((t) => (
              <li key={t.id} className="py-3">
                <p className="text-sm text-muted">{dateTime(t.ts)} · {t.kind === 'where' ? 'where something is' : 'a question'}</p>
                <p className="text-lg"><span className="font-semibold">Asked: </span>{t.heard}</p>
                <p className="text-lg text-muted"><span className="font-semibold">Answered: </span>{t.reply}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-5">
        <p className="font-display text-xl font-bold">Notes heard ({x.lines.length})</p>
        <p className="text-sm text-muted mb-3">Things said to be remembered, turned to text by ElevenLabs, and the memories Memora read from them.</p>
        {!x.lines.length ? <p className="text-muted">Nothing spoken yet.</p> : (
          <ul className="divide-y divide-line">
            {x.lines.map((l) => (
              <li key={l.id} className="py-3">
                <p className="text-lg leading-snug">“{l.text}”</p>
                <p className="text-xs text-muted">{dateTime(l.ts)} · {l.source === 'glasses' ? 'from the glasses' : 'spoken'}</p>
                {l.memories.length > 0 ? (
                  <ul className="mt-2 space-y-1">{l.memories.map((m) => <li key={m.id} className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">→</span><span>{m.text}</span><State s={m.status} /></li>)}</ul>
                ) : <p className="mt-1 text-sm text-muted">No memory read from this yet.</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-5">
        <p className="font-display text-xl font-bold">Seen by the camera</p>
        <p className="text-sm text-muted mb-3">A known face that stayed in view starts recall practice. Memora waits, nudges only after the team's waiting time, and writes down how it went for you to review.</p>
        {!x.practice.length ? <p className="text-muted">No one has been recognised yet.</p> : (
          <ul className="divide-y divide-line">
            {x.practice.map((p) => (
              <li key={p.id} className="py-2 flex flex-wrap items-center gap-2">
                <span className="font-semibold mr-auto">{p.person || 'Someone'}</span>
                <span className="text-sm text-muted">{dateTime(p.started_at)}</span>
                <Chip tone={p.recalled ? 'sage' : 'plain'}>{p.recalled ? 'Placed them' : p.ended_at ? 'Needed help' : 'In progress'}</Chip>
                <span className="text-sm text-muted">{p.level} nudge{p.level === 1 ? '' : 's'}</span>
              </li>
            ))}
          </ul>
        )}
        {x.from_practice.length > 0 && (
          <div className="mt-3"><p className="label">Written down from practice</p>
            <ul className="space-y-1">{x.from_practice.map((m) => <li key={m.id} className="flex flex-wrap items-center gap-2 text-sm"><span>{m.text}</span><State s={m.status} /></li>)}</ul></div>
        )}
        {x.unknown_faces_today > 0 && <div className="mt-3"><Notice tone="gold">{x.unknown_faces_today} time{x.unknown_faces_today === 1 ? '' : 's'} today a face matched no one in People. Only the count is kept, plus at most a few held snapshots in Review.</Notice></div>}
      </Card>

      {x.newcomers.length > 0 && (
        <Card className="p-5">
          <p className="font-display text-xl font-bold">New faces the camera saw</p>
          <p className="text-sm text-muted mb-3">Held for a caregiver: name them in Review, then add their agreement and photo in People.</p>
          <ul className="flex flex-wrap gap-4">{x.newcomers.map((n) => <li key={n.id} className="text-center"><Snapshot pid={pid} id={n.snapshot_id} size={140} /><p className="mt-1 font-semibold">{n.name}</p><p className="text-xs text-muted">{dateTime(n.first_seen)} · {n.status === 'confirmed' ? 'named' : 'waiting'}</p></li>)}</ul>
        </Card>
      )}

      {x.seen.length > 0 && (
        <Card className="p-5">
          <p className="font-display text-xl font-bold">Belongings the glasses saw</p>
          <ul className="divide-y divide-line">{x.seen.map((s) => <li key={s.id} className="py-2 flex flex-wrap gap-2"><span className="font-semibold">{s.item}</span><span className="text-muted mr-auto">{s.place}</span><span className="text-sm text-muted">{dateTime(s.noted_at)}</span></li>)}</ul>
        </Card>
      )}

      <Card className="p-5">
        <div className="flex items-center"><p className="font-display text-xl font-bold mr-auto">What the backend just did</p><Btn kind="ghost" onClick={() => d.reload?.()}>Refresh</Btn></div>
        {!x.trail.length ? <p className="text-muted">Nothing yet this session.</p> : <ul className="mt-2 space-y-1 text-sm">{x.trail.map((e) => <li key={e.id}><span className="text-muted tabular-nums">{new Date(e.ts).toLocaleTimeString()}</span> · {e.text}</li>)}</ul>}
      </Card>
    </div>
  );
}
