import React from 'react';
import { useSession } from './session.js';
import { WrongArea } from './Auth.jsx';
import PatientSignIn from './PatientSignIn.jsx';
import VoiceDiary from './views/VoiceDiary.jsx';
import Geofence from './views/Geofence.jsx';
import { Btn, Card } from './ui.jsx';

// The Android app is the patient's voice agent and nothing else: sign in with the patient code and PIN, then one big button to talk to
// Memora (the Voice Diary, with recall help, a supportive voice, the choice of voice and the live camera view). Everything else is on the website.
export default function PatientVoiceApp() {
  const s = useSession();
  if (s.status === 'loading') return <div className="p-10 text-muted">Loading…</div>;
  if (s.status === 'error') return <div className="p-10"><Card className="p-6 max-w-lg"><b>Could not reach the server.</b><p className="text-muted mt-1">{s.error}</p><Btn className="mt-4" onClick={() => window.location.reload()}>Try again</Btn></Card></div>;
  if (s.status === 'anon') return <PatientSignIn onAuthed={s.setMe} />;
  if (s.me.user.role !== 'patient') return <WrongArea youAre={s.me.user.role === 'admin' ? 'the Memora team' : 'a caregiver'} message="This part of the app is for the patient. Sign out to continue as the patient." onSignOut={s.signOut} />;
  return (
    <div className="min-h-screen px-4 pb-10">
      <header className="flex items-center justify-between py-4">
        <span className="text-xs font-bold tracking-[0.25em] text-terra">MY MEMORA</span>
        <Btn kind="ghost" onClick={async () => { await s.signOut(); }}>Sign out</Btn>
      </header>
      <VoiceDiary pid={s.me.user.patient_id} />
      <Geofence pid={s.me.user.patient_id} />
      <p className="text-center text-xs text-muted pt-6">Memora app · {__BUILD__}</p>
    </div>
  );
}
