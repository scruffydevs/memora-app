import React from 'react';
import { useSession } from './session.js';
import { WrongArea } from './Auth.jsx';
import PatientSignIn from './PatientSignIn.jsx';
import VoiceDiary from './views/VoiceDiary.jsx';
import { Btn, Card } from './ui.jsx';

// The patient's side of the Android app: sign in with the patient code and PIN, then one big button to talk to Memora.
export default function PatientVoiceApp({ onSwitch }) {
  const s = useSession();
  const switchLink = <>Not the patient? <button type="button" className="text-terra font-semibold hover:underline" onClick={onSwitch}>Switch</button></>;
  if (s.status === 'loading') return <div className="p-10 text-muted">Loading…</div>;
  if (s.status === 'error') return <div className="p-10"><Card className="p-6 max-w-lg"><b>Could not reach the server.</b><p className="text-muted mt-1">{s.error}</p><Btn className="mt-4" onClick={() => window.location.reload()}>Try again</Btn></Card></div>;
  if (s.status === 'anon') return <PatientSignIn onAuthed={s.setMe} footer={switchLink} />;
  if (s.me.user.role !== 'patient') return <WrongArea youAre={s.me.user.role === 'admin' ? 'the Memora team' : 'a caregiver'} message="This part of the app is for the patient. Sign out to continue as the patient." onSignOut={s.signOut} />;
  return (
    <div className="min-h-screen px-4 pb-10">
      <header className="flex items-center justify-between py-4">
        <span className="text-xs font-bold tracking-[0.25em] text-terra">MY MEMORA</span>
        <Btn kind="ghost" onClick={async () => { await s.signOut(); }}>Sign out</Btn>
      </header>
      <VoiceDiary pid={s.me.user.patient_id} />
    </div>
  );
}
