import React, { useEffect, useRef, useState } from 'react';
import { api, subscribe } from '../api.js';
import { Card, Chip, H2, Notice, useAsync } from '../ui.jsx';
import { Teach, Search } from '../ShowcaseMemory.jsx';

// What Memora is doing behind the screens for this person, as it happens, and how it remembers.
// Everything here is real: the feed is the server's own activity for this patient, the memory search runs the real engine.
const KIND = {
  watch: ['Watch', 'sage'], live: ['Live', 'terra'], log: ['Care log', 'gold'], observation: ['Log arena', 'gold'],
  profile: ['Patient file', 'plain'], team: ['Team', 'plain'], memory: ['Memory', 'terra'],
};
const clock = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Feed({ pid, onEvent }) {
  const [items, setItems] = useState([]);
  const [on, setOn] = useState(false);

  useEffect(() => {
    let live = true;
    setItems([]);
    api.get(`/api/patients/${pid}/activity?limit=60`).then((rows) => { if (live) setItems(rows.slice().reverse()); }).catch(() => {});
    const stop = subscribe(`/api/patients/${pid}/activity/stream`, {
      onOpen: () => setOn(true), onError: () => setOn(false),
      onMessage: (raw) => { const e = JSON.parse(raw); setItems((cur) => (cur.some((x) => x.id === e.id) ? cur : [e, ...cur].slice(0, 80))); onEvent?.(e); },
    });
    return () => { live = false; stop(); };
  }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Card className="p-0 overflow-hidden">
      <div className="flex items-center gap-3 px-5 py-4 border-b border-line">
        <div className="mr-auto"><p className="font-display text-xl font-bold">What Memora is doing</p><p className="text-sm text-muted">Each line is something the server just did for this person. Counts and labels only, never the content of a record.</p></div>
        <Chip tone={on ? 'sage' : 'plain'}>{on ? 'Live' : 'Connecting'}</Chip>
      </div>
      {items.length === 0
        ? <p className="p-8 text-center text-muted">Nothing yet. Lines appear here when carers, the watch app or the team use Memora.</p>
        : (
          <ul className="divide-y divide-line max-h-[26rem] overflow-y-auto">
            {items.map((e) => {
              const [label, tone] = KIND[e.kind] || [e.kind, 'plain'];
              return (
                <li key={e.id} className="px-5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="tabular-nums text-muted w-[5.5rem] shrink-0">{clock(e.ts)}</span>
                  <Chip tone={tone}>{label}</Chip>
                  <span className="flex-1 min-w-[12rem]">{e.text}</span>
                </li>
              );
            })}
          </ul>
        )}
    </Card>
  );
}

function Pipeline({ pid, tick }) {
  const { data, loading, error } = useAsync(() => api.get(`/api/patients/${pid}/data-overview`), [pid, tick]);
  if (loading && !data) return <p className="text-muted">Loading…</p>;
  if (error) return <Notice tone="terra">{error.message}</Notice>;
  const cats = data.categories.filter((c) => c.key !== 'memories');
  const mem = data.categories.find((c) => c.key === 'memories');
  const tone = { collected: 'sage', available: 'gold', off: 'terra' };
  return (
    <div className="flex flex-col lg:flex-row lg:items-stretch gap-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 flex-1">
        {cats.map((c) => (
          <div key={c.key} className="rounded-xl border border-line bg-card p-3">
            <p className="text-xs text-muted leading-tight">{c.label}</p>
            <p className="font-display text-2xl font-bold tabular-nums mt-1">{c.count}<span className="text-xs font-body font-normal text-muted ml-1">{c.unit}</span></p>
            <div className="mt-1"><Chip tone={tone[c.state]}>{c.state === 'collected' ? 'Collected' : c.state === 'off' ? 'Needs consent' : 'Empty'}</Chip></div>
          </div>
        ))}
      </div>
      <div className="hidden lg:flex items-center text-3xl text-terra" aria-hidden="true">→</div>
      <div className="lg:hidden text-center text-3xl text-terra" aria-hidden="true">↓</div>
      <div className="rounded-xl border-2 border-terra/40 bg-tterra p-5 lg:w-64 flex flex-col justify-center">
        <p className="text-xs font-bold tracking-[0.2em] text-terra">MEMORY ENGINE</p>
        <p className="font-display text-4xl font-bold tabular-nums mt-1">{mem.count}</p>
        <p className="text-sm">current memories</p>
        <p className="text-xs text-muted mt-2">{data.tiers.t0} Tier 0 · {data.tiers.t1} Tier 1 · {data.tiers.t2} Tier 2</p>
        <p className="text-xs text-muted">{mem.detail[1]}, {mem.detail[2]}</p>
      </div>
    </div>
  );
}

export default function PatientShowcase({ pid, isTeam = false }) {
  // When the backend does something, refresh the numbers (at most once a second).
  const [tick, setTick] = useState(0);
  const timer = useRef(null);
  const bump = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setTick((t) => t + 1), 800); };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="space-y-8">
      <Feed pid={pid} onEvent={bump} />
      <section className="space-y-3">
        <H2 hint="What goes in, and what the memory engine holds for this person.">How the data flows</H2>
        <Pipeline pid={pid} tick={tick} />
      </section>
      {isTeam && <Teach pid={pid} />}
      <Search pid={pid} />
    </div>
  );
}
