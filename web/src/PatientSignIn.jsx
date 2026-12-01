import React, { useState } from 'react';
import { api } from './api.js';
import { Brand } from './Auth.jsx';
import { Btn, Card, Field, Notice } from './ui.jsx';

// A patient signs in with their patient code and the PIN the team set. Used by the website and by the app.
export default function PatientSignIn({ onAuthed, footer }) {
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    const c = code.trim().toUpperCase();
    // A caregiver connection code (like ABCDE-FGHJK) is a different thing; say so instead of just failing.
    if (!/^MP-[A-Z0-9]{6}$/.test(c)) return setErr('A patient code looks like MP-ABC123. What you typed looks like something else, such as a caregiver connection code. The patient code is on the patient’s page in the team console.');
    setBusy(true);
    try { onAuthed(await api.post('/api/auth/patient-login', { code: c, pin })); }
    catch (er) { setErr(er.message.startsWith('That email') ? 'That patient code and PIN do not match. The PIN is the one the Memora team set for this patient.' : er.message); } finally { setBusy(false); }
  };
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <Card className="w-full max-w-md p-8">
        <Brand label="MY MEMORA" />
        <h2 className="font-display text-2xl font-bold mb-1">Welcome</h2>
        <p className="text-muted mb-5">Sign in with your patient code and the PIN the Memora team gave you.</p>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Patient code"><input className="input uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="MP-ABC123" autoCapitalize="characters" autoComplete="username" required /></Field>
          <Field label="PIN"><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="current-password" required /></Field>
          {err && <Notice tone="terra">{err}</Notice>}
          <Btn className="w-full" disabled={busy}>{busy ? 'One moment…' : 'Sign in'}</Btn>
        </form>
        {footer && <p className="text-xs text-muted mt-5">{footer}</p>}
        <p className="text-xs text-muted mt-5 text-center">Memora app · {__BUILD__}</p>
      </Card>
    </div>
  );
}
