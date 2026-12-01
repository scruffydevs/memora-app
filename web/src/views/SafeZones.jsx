import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, Field, H2, Notice, Toggle, dateTime, useAsync } from '../ui.jsx';
import ZoneMap from './ZoneMap.jsx';

// Safe zones: the caregiver marks, on a map, where the patient should be (home, the park, the clinic). Memora watches the phone's location;
// if they leave a safe zone and are not back inside the grace period, the caregiver gets an alert here. Zones are saved as Places.
const GRACE = [1, 2, 5, 10, 15, 30];
const BLANK = { id: null, label: 'Home', lat: '', lon: '', radius_m: 150, safe_zone: true, grace_minutes: 5 };

export function AlertList({ pid, onChanged, compact = false }) {
  const { data, reload } = useAsync(() => api.get(`/api/patients/${pid}/zone-alerts`), [pid]);
  const [msg, setMsg] = useState(null);
  useEffect(() => { const t = setInterval(reload, 15000); return () => clearInterval(t); }, [reload]);
  const act = async (a, verb) => { setMsg(null); try { await api.post(`/api/patients/${pid}/zone-alerts/${a.id}/${verb}`); reload(); onChanged?.(); } catch (e) { setMsg({ tone: 'terra', t: e.message }); } };
  const open = (data || []).filter((a) => a.status === 'raised' || a.status === 'acknowledged');
  const past = (data || []).filter((a) => a.status === 'resolved').slice(0, 5);
  if (compact && !open.length) return null;
  return (
    <div className="space-y-3">
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      {open.map((a) => (
        <div key={a.id} className="rounded-xl border-2 border-terra bg-tterra p-4 flex flex-wrap items-center gap-3" role="alert">
          <div className="mr-auto">
            <p className="font-display text-xl font-bold">Left {a.label}</p>
            <p className="text-sm">At {dateTime(a.left_at)} and not back after {a.grace_minutes} minute{a.grace_minutes === 1 ? '' : 's'}.{a.status === 'acknowledged' && <> {a.acknowledged_by} is on it.</>}</p>
          </div>
          {a.status === 'raised' && <Btn onClick={() => act(a, 'ack')}>I am on it</Btn>}
          <Btn kind="ghost" onClick={() => act(a, 'resolve')}>They are safe</Btn>
        </div>
      ))}
      {!compact && (open.length === 0 ? <Card className="p-4 text-muted text-center">No alerts. If they leave a safe zone and are not back in time, it shows here.</Card> : null)}
      {!compact && past.length > 0 && <Card className="p-4"><p className="label">Recent</p><ul className="space-y-1 text-sm">{past.map((a) => <li key={a.id}><b>{a.label}</b> · {dateTime(a.left_at)} · {a.resolved_by === 'returned' ? 'came back' : `resolved by ${a.resolved_by}`}</li>)}</ul></Card>}
    </div>
  );
}

export default function SafeZones({ pid }) {
  const { data, loading, error, reload } = useAsync(() => api.get(`/api/patients/${pid}/places`), [pid]);
  const [f, setF] = useState(BLANK);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const small = f.safe_zone && Number(f.radius_m) < 100;

  const here = () => {
    if (!('geolocation' in navigator)) return setMsg({ tone: 'terra', t: 'This browser has no location access.' });
    navigator.geolocation.getCurrentPosition((p) => { set({ lat: p.coords.latitude.toFixed(6), lon: p.coords.longitude.toFixed(6) }); setMsg({ tone: 'sage', t: `Used your current location, accurate to about ${Math.round(p.coords.accuracy)} m.` }); },
      (e) => setMsg({ tone: 'terra', t: `Location: ${e.message}` }), { enableHighAccuracy: true, timeout: 15000 });
  };
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const body = { label: f.label, lat: f.lat, lon: f.lon, radius_m: f.radius_m, safe_zone: f.safe_zone, grace_minutes: f.grace_minutes };
      if (f.id) await api.put(`/api/places/${f.id}`, body); else await api.post(`/api/patients/${pid}/places`, body);
      setMsg({ tone: 'sage', t: f.safe_zone ? `${f.label} saved. You will be alerted if they leave it and are not back within ${f.grace_minutes} minutes.` : `${f.label} saved.` });
      setF(BLANK); reload();
    } catch (e) { setMsg({ tone: 'terra', t: e.message === 'radius_too_small_for_alerts' ? 'A safe zone needs a circle of at least 100 m, so ordinary GPS drift does not raise false alerts.' : e.message === 'bad_coordinates' ? 'Drop a pin on the map first.' : e.message }); }
    finally { setBusy(false); }
  };
  const del = async (z) => { if (window.confirm(`Remove ${z.label}?`)) { await api.del(`/api/places/${z.id}`); if (f.id === z.id) setF(BLANK); reload(); } };
  const edit = (z) => setF({ id: z.id, label: z.label, lat: z.lat ?? '', lon: z.lon ?? '', radius_m: z.radius_m, safe_zone: z.safe_zone, grace_minutes: z.grace_minutes });

  return (
    <div className="space-y-6">
      <H2 hint="Mark on the map where they should be. If they leave a safe zone and are not back within the grace time, you get an alert here. Coordinates are Tier 0: never sent to an AI model.">Safe zones</H2>
      <AlertList pid={pid} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <ZoneMap zones={(data || []).filter((z) => z.id !== f.id)} draft={f.lat === '' ? null : f} onDraft={(d) => set(d)} />
        <Card className="p-5 space-y-4">
          <p className="font-display text-xl font-bold">{f.id ? `Change ${f.label}` : 'Add a zone'}</p>
          <Field label="Name"><input className="input" value={f.label} onChange={(e) => set({ label: e.target.value })} placeholder="Home, the park, the clinic" /></Field>
          <Toggle checked={f.safe_zone} onChange={(v) => set({ safe_zone: v })} label="Alert me when they leave this zone" hint="Leave it off for a place you just want to know about, like the pharmacy." />
          {f.safe_zone && (
            <Field label="Wait before alerting" hint="Alert only if they are still outside after this long">
              <select className="input" value={f.grace_minutes} onChange={(e) => set({ grace_minutes: Number(e.target.value) })}>{GRACE.map((m) => <option key={m} value={m}>{m} minute{m === 1 ? '' : 's'}</option>)}</select>
            </Field>
          )}
          <Field label={`Size: ${f.radius_m} m`} hint="Inside this circle counts as being there">
            <input type="range" min="50" max="1000" step="10" value={f.radius_m} onChange={(e) => set({ radius_m: Number(e.target.value) })} className="w-full" aria-label="Radius in metres" />
          </Field>
          {small && <Notice tone="gold">Under 100 m, normal GPS drift can raise false alerts. A safe zone needs at least 100 m.</Notice>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Latitude"><input className="input" value={f.lat} onChange={(e) => set({ lat: e.target.value })} inputMode="decimal" /></Field>
            <Field label="Longitude"><input className="input" value={f.lon} onChange={(e) => set({ lon: e.target.value })} inputMode="decimal" /></Field>
          </div>
          {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
          <div className="flex flex-wrap gap-2"><Btn kind="ghost" onClick={here}>Use my current location</Btn><Btn disabled={busy || small} onClick={save}>{f.id ? 'Save changes' : 'Save zone'}</Btn>{f.id && <Btn kind="ghost" onClick={() => setF(BLANK)}>Cancel</Btn>}</div>
        </Card>
      </div>
      {loading ? <p className="text-muted">Loading…</p> : error ? <Notice tone="terra">{error.message}</Notice> : !data.length ? null : (
        <Card className="divide-y divide-line">
          {data.map((z) => (
            <div key={z.id} className="p-4 flex flex-wrap items-center gap-3">
              <div className="mr-auto">
                <p className="font-semibold flex items-center gap-2">{z.label}{z.safe_zone && <Chip tone="sage">Safe zone · alert after {z.grace_minutes} min</Chip>}</p>
                <p className="text-sm text-muted tabular-nums">{z.lat != null ? `${Number(z.lat).toFixed(5)}, ${Number(z.lon).toFixed(5)} · ${z.radius_m} m` : 'No coordinates yet'}</p>
              </div>
              <Btn kind="ghost" onClick={() => edit(z)}>Change</Btn><Btn kind="danger" onClick={() => del(z)}>Remove</Btn>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

// A bar at the top of the caregiver dashboard whenever something needs them: it stays until they say they are on it, or the patient is back.
export function AlertBar({ pid, go }) {
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  return <div key={`${pid}-${tick}`} className="mb-4"><AlertList pid={pid} compact onChanged={refresh} />{go && null}</div>;
}
