import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, H2, Notice, Toggle, useAsync } from '../ui.jsx';

// The team decides how Memora helps when the patient is trying to remember someone. Memora never decides this alone:
// it waits as long as set here, then gives at most this many gentle nudges, and never more sessions than the daily limit.
const LEVELS = [
  [1, 'Level 1: the kind of person ("someone from your family")'],
  [2, 'Up to level 2: and a detail ("your neighbour, brings jasmine on Fridays")'],
  [3, 'Up to level 3: and the first letter of their name'],
  [4, 'Up to level 4: and the name itself'],
];

export default function RecallSettings({ pid }) {
  const { data, reload } = useAsync(() => api.get(`/api/patients/${pid}/recall-settings`), [pid]);
  const [f, setF] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (data) setF({ enabled: data.enabled, wait_seconds: data.wait_seconds, max_levels: data.max_levels, daily_limit: data.daily_limit }); }, [data]);
  if (!f) return null;
  const save = async () => {
    try { await api.put(`/api/patients/${pid}/recall-settings`, f); reload(); setMsg({ tone: 'sage', t: 'Saved.' }); } catch (e) { setMsg({ tone: 'terra', t: e.message }); }
  };
  return (
    <Card className="p-6 space-y-4">
      <H2 hint="Trying to remember someone is good for them. Memora encourages and waits first. It only gives a nudge after the time you set here, or when the patient asks for help.">Recall nudges</H2>
      <Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label="Help when they are trying to remember someone" hint="Off: Memora never gives recall nudges." />
      {f.enabled && (
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block"><span className="label">Wait before a nudge (seconds)</span>
            <input className="input" type="number" min="3" max="120" value={f.wait_seconds} onChange={(e) => setF({ ...f, wait_seconds: e.target.value })} /></label>
          <label className="block sm:col-span-2"><span className="label">How much help it may give</span>
            <select className="input" value={f.max_levels} onChange={(e) => setF({ ...f, max_levels: Number(e.target.value) })}>{LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="block"><span className="label">Practice sessions a day</span>
            <input className="input" type="number" min="1" max="30" value={f.daily_limit} onChange={(e) => setF({ ...f, daily_limit: e.target.value })} /></label>
        </div>
      )}
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      <Btn onClick={save}>Save</Btn>
    </Card>
  );
}
