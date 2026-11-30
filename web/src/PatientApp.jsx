import React, { useState } from 'react';
import { api } from './api.js';
import { useSession } from './session.js';
import { Brand, WrongArea } from './Auth.jsx';
import { Btn, Card, Chip, Field, Notice, useAsync } from './ui.jsx';
import { Link } from './router.jsx';
import Vault from './views/Vault.jsx';
import Portfolio from './views/Portfolio.jsx';
import DataOverview from './views/DataOverview.jsx';
import Watch from './views/Watch.jsx';
import PatientShowcase from './views/PatientShowcase.jsx';
import FamilyWeb from './views/FamilyWeb.jsx';

// /patient: the patient's own section. They sign in with their patient code and a PIN the team set, and see everything
// Memora holds about them: the vault, their portfolio, their data, and how Memora remembers. They can review what is waiting
// for them; nothing else can be changed from here. The team can open it for any patient (/patient/<id>) to see what they see.
function SignIn({ onAuthed }) {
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
        <p className="text-xs text-muted mt-5">Memora team or caregiver? <Link to="/admin" className="text-terra font-semibold hover:underline">Team sign-in</Link> · <Link to="/caregiver" className="text-terra font-semibold hover:underline">Caregiver sign-in</Link></p>
      </Card>
    </div>
  );
}

const TABS = [['vault', 'Vault'], ['family', 'Family web'], ['portfolio', 'Portfolio'], ['data', 'My data'], ['watch', 'Watch'], ['showcase', 'How Memora works']];

function Portal({ pid, isTeam, onSignOut }) {
  const [tab, setTab] = useState('vault');
  const info = useAsync(() => api.get(`/api/patients/${pid}/profile`), [pid]);
  const name = info.data?.profile?.preferred_name || info.data?.patient?.name || '';
  const views = {
    vault: <Vault pid={pid} />,
    family: <FamilyWeb pid={pid} canAdd={isTeam} />,
    portfolio: <Portfolio pid={pid} admin={false} />,
    data: <DataOverview pid={pid} />,
    watch: <Watch pid={pid} />,
    showcase: <PatientShowcase pid={pid} isTeam={isTeam} />,
  };
  return (
    <div className="max-w-6xl mx-auto px-4 pb-16">
      <header className="flex flex-wrap items-center gap-3 py-5">
        <div className="mr-auto">
          {isTeam ? <Link to={`/admin/patients/${pid}`} className="inline-block py-2 text-sm text-terra font-semibold hover:underline">← Back to the team console</Link> : <div className="text-xs font-bold tracking-[0.25em] text-terra">MY MEMORA</div>}
          <div className="font-display text-3xl font-bold leading-tight mt-1">{isTeam ? (info.data?.patient?.name || 'Patient') : name ? `Hello, ${name}` : 'Hello'}</div>
        </div>
        {isTeam && <Chip tone="gold">Team view: what the patient sees</Chip>}
        {info.data && <Chip tone="plain">{info.data.patient.patient_code}</Chip>}
        <Btn kind="ghost" onClick={onSignOut}>Sign out</Btn>
      </header>
      <nav className="tabs-scroll flex gap-1 overflow-x-auto border-b border-line mb-6" aria-label="My Memora">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={(e) => { setTab(k); e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }}
            className={`px-4 py-2.5 font-semibold whitespace-nowrap border-b-[3px] -mb-px transition ${tab === k ? 'border-terra text-terra' : 'border-transparent text-muted hover:text-ink'}`}>{l}</button>
        ))}
      </nav>
      <div key={`${tab}-${pid}`}>{views[tab]}</div>
      <p className="text-xs text-muted mt-10 text-center">This is everything Memora holds about {isTeam ? 'this person' : 'you'}. Memora describes what is written down; it does not diagnose.</p>
    </div>
  );
}

export default function PatientApp({ path }) {
  const s = useSession();
  const { me } = s;
  if (s.status === 'loading') return <div className="p-10 text-muted">Loading…</div>;
  if (s.status === 'error') return <div className="p-10"><Card className="p-6 max-w-lg"><b>Could not reach the server.</b><p className="text-muted mt-1">{s.error}</p><Btn className="mt-4" onClick={() => window.location.reload()}>Try again</Btn></Card></div>;
  if (s.status === 'anon') return <SignIn onAuthed={s.setMe} />;
  if (me.user.role === 'caregiver') return <WrongArea youAre="a caregiver" goTo="/caregiver" goLabel="Go to your dashboard" onSignOut={s.signOut} />;
  if (me.user.role === 'admin') {
    const m = path.match(/^\/patient\/(\d+)$/);
    if (!m) return <WrongArea youAre="the Memora team" message="Open a patient from the team console to see what they see." goTo="/admin" goLabel="Go to the team console" onSignOut={s.signOut} />;
    return <Portal pid={Number(m[1])} isTeam onSignOut={s.signOut} />;
  }
  return <Portal pid={me.user.patient_id} isTeam={false} onSignOut={s.signOut} />;
}
