import React, { useState } from 'react';
import { useSession } from './session.js';
import CaregiverApp from './CaregiverApp.jsx';
import PatientVoiceApp from './PatientVoiceApp.jsx';
import { Brand } from './Auth.jsx';
import { Btn, Card } from './ui.jsx';

// The Android app serves two people: a caregiver (the dashboard) and the patient (the voice diary). The phone remembers
// which one it is, so the choice is made once. The team console is not part of the app.
const KEY = 'memora_area';
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const write = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ } };

function Caregiver({ onSwitch }) {
  const s = useSession();
  return (
    <>
      <CaregiverApp />
      {s.status === 'anon' && <p className="fixed bottom-3 inset-x-0 text-center text-xs text-muted">Not a caregiver? <button type="button" className="text-terra font-semibold hover:underline" onClick={onSwitch}>Switch</button></p>}
    </>
  );
}

export default function AppEntry() {
  const [area, setArea] = useState(read());
  const pick = (v) => { write(v); setArea(v); };
  if (area === 'patient') return <PatientVoiceApp onSwitch={() => pick(null)} />;
  if (area === 'caregiver') return <Caregiver onSwitch={() => pick(null)} />;
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <Card className="w-full max-w-md p-8">
        <Brand label="MEMORA" />
        <h2 className="font-display text-2xl font-bold mb-1">Who is using this phone?</h2>
        <p className="text-muted mb-6">You only need to choose once.</p>
        <div className="space-y-3">
          <Btn className="w-full !min-h-[64px] text-lg" onClick={() => pick('patient')}>I am the patient</Btn>
          <Btn kind="ghost" className="w-full !min-h-[64px] text-lg" onClick={() => pick('caregiver')}>I am a caregiver</Btn>
        </div>
      </Card>
    </div>
  );
}
