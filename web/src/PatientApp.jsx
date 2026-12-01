import React, { useState } from 'react';
import { useSession } from './session.js';
import { WrongArea } from './Auth.jsx';
import PatientSignIn from './PatientSignIn.jsx';
import VoiceDiary from './views/VoiceDiary.jsx';
import { Btn, Card, Chip, useAsync } from './ui.jsx';
import { api } from './api.js';
import { Link } from './router.jsx';
import { APP_MODE } from './api.js';
import Vault from './views/Vault.jsx';
import Portfolio from './views/Portfolio.jsx';
import DataOverview from './views/DataOverview.jsx';
import Watch from './views/Watch.jsx';
import PatientShowcase from './views/PatientShowcase.jsx';
import FamilyWeb from './views/FamilyWeb.jsx';
import PeopleWeb from './views/PeopleWeb.jsx';
import Remind from './views/Remind.jsx';
import Captured from './views/Captured.jsx';

// /patient: the patient's own section. They sign in with their patient code and a PIN the team set, and see everything
// Memora holds about them: the vault, their portfolio, their data, and how Memora remembers. They can review what is waiting
// for them; nothing else can be changed from here. The team can open it for any patient (/patient/<id>) to see what they see.

const TEAM_TAB = ['captured', 'Captured'];
const TABS = [['talk', 'Talk'], ['remind', 'Remind'], ['vault', 'Vault'], ['family', 'Family web'], ['people', 'People web'], ['portfolio', 'Portfolio'], ['data', 'My data'], ['watch', 'Watch'], ['showcase', 'How Memora works']];

function Portal({ pid, isTeam, onSignOut }) {
  const [tab, setTab] = useState('talk');
  const info = useAsync(() => api.get(`/api/patients/${pid}/profile`), [pid]);
  const name = info.data?.profile?.preferred_name || info.data?.patient?.name || '';
  const views = {
    remind: <Remind pid={pid} canEdit={isTeam} />,
    captured: <Captured pid={pid} />,
    talk: <VoiceDiary pid={pid} greet={false} demo={isTeam} />,
    vault: <Vault pid={pid} />,
    family: <FamilyWeb pid={pid} canAdd={isTeam} />,
    people: <PeopleWeb pid={pid} patientName={name || 'The patient'} canAddPeople={isTeam} />,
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
        {(isTeam ? [...TABS.slice(0, 2), TEAM_TAB, ...TABS.slice(2)] : TABS).map(([k, l]) => (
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
  if (s.status === 'anon') return <PatientSignIn onAuthed={s.setMe} footer={APP_MODE ? null : <>Memora team or caregiver? <Link to="/admin" className="text-terra font-semibold hover:underline">Team sign-in</Link> · <Link to="/caregiver" className="text-terra font-semibold hover:underline">Caregiver sign-in</Link></>} />;
  if (me.user.role === 'caregiver') return <WrongArea youAre="a caregiver" goTo="/caregiver" goLabel="Go to your dashboard" onSignOut={s.signOut} />;
  if (me.user.role === 'admin') {
    const m = path.match(/^\/patient\/(\d+)$/);
    if (!m) return <WrongArea youAre="the Memora team" message="Open a patient from the team console to see what they see." goTo="/admin" goLabel="Go to the team console" onSignOut={s.signOut} />;
    return <Portal pid={Number(m[1])} isTeam onSignOut={s.signOut} />;
  }
  return <Portal pid={me.user.patient_id} isTeam={false} onSignOut={s.signOut} />;
}
