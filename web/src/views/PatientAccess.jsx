import React, { useState } from 'react';
import { api } from '../api.js';
import { Btn, Card, Chip, H2, Notice, dateTime, useAsync } from '../ui.jsx';

// Admin: the patient's own sign-in. A patient code (like MP-ABC123) and a PIN the team sets. The PIN is shown once.
export default function PatientAccess({ pid }) {
  const { data, reload } = useAsync(() => api.get(`/api/admin/patients/${pid}/pin`), [pid]);
  const [pin, setPin] = useState('');
  const [made, setMade] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data) return null;

  const set = async () => {
    setErr(''); setMade(null);
    if (pin && !/^\d{4,8}$/.test(pin)) return setErr('A PIN is 4 to 8 digits.');
    setBusy(true);
    try { setMade(await api.post(`/api/admin/patients/${pid}/pin`, pin ? { pin } : {})); setPin(''); reload(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const off = async () => {
    if (!window.confirm('Switch off sign-in for this patient? Anyone signed in is signed out now.')) return;
    try { await api.del(`/api/admin/patients/${pid}/pin`); setMade(null); reload(); } catch (e) { setErr(e.message); }
  };

  return (
    <Card className="p-6">
      <H2 hint="The patient, or their family, opens Memora's patient section with their patient code and a PIN. They can read their own file and review what Memora has learned; they cannot change anything else.">Patient sign-in</H2>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Chip tone={data.enabled ? 'sage' : 'plain'}>{data.enabled ? 'Sign-in is on' : 'Sign-in is off'}</Chip>
        <span className="text-sm">Patient code <b className="font-mono text-base">{data.patient_code}</b></span>
        {data.set_at && <span className="text-sm text-muted">PIN set {dateTime(data.set_at)}</span>}
        {data.last_login && <span className="text-sm text-muted">Last signed in {dateTime(data.last_login)}</span>}
      </div>
      {made && (
        <div className="mb-4"><Notice tone="sage">
          <p>PIN for <b className="font-mono">{made.patient_code}</b>: <b className="font-mono text-2xl tracking-widest">{made.pin}</b></p>
          <p className="text-sm mt-1">Shown once. Give it to the patient or their family, who sign in at the Memora website under <b>/patient</b>. Anyone signed in with the old PIN has been signed out.</p>
        </Notice></div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="block"><span className="label">PIN (leave empty to make one)</span><input className="input !w-44" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="6 digits made for you" /></label>
        <Btn disabled={busy} onClick={set}>{data.enabled ? 'Set a new PIN' : 'Turn on sign-in'}</Btn>
        {data.enabled && <Btn kind="danger" onClick={off}>Switch off</Btn>}
      </div>
      {err && <div className="mt-3"><Notice tone="terra">{err}</Notice></div>}
    </Card>
  );
}
