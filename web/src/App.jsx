import React, { Suspense, lazy } from 'react';
import { usePath } from './router.jsx';
import { APP_MODE } from './api.js';
import Landing from './Landing.jsx';

// The Android app (APP_MODE) is the patient's voice agent only: sign in with the patient code and PIN, then one big button to talk to
// Memora. Caregivers and the Memora team use the website: "/caregiver" is for caregivers (read the patient file, log), "/admin" is the
// Memora team (profiling, accounts, the backend showcase at "/admin/showcase"), and "/patient" is the patient's full portal. None of
// those is part of the app's bundle.
const AdminApp = APP_MODE ? null : lazy(() => import('./AdminApp.jsx'));
const CaregiverApp = APP_MODE ? null : lazy(() => import('./CaregiverApp.jsx'));
const PatientApp = APP_MODE ? null : lazy(() => import('./PatientApp.jsx')); // the website's patient section: code + PIN, the full portal
const PatientVoiceApp = APP_MODE ? lazy(() => import('./PatientVoiceApp.jsx')) : null; // the app: only the voice agent

const Loading = <div className="p-10 text-muted">Loading…</div>;

export default function App() {
  const path = usePath();
  if (APP_MODE) return <Suspense fallback={Loading}><PatientVoiceApp /></Suspense>;
  if (path === '/admin' || path.startsWith('/admin/')) return <Suspense fallback={Loading}><AdminApp path={path} /></Suspense>;
  if (path === '/patient' || path.startsWith('/patient/')) return <Suspense fallback={Loading}><PatientApp path={path} /></Suspense>;
  if (path === '/caregiver' || path.startsWith('/caregiver/')) return <Suspense fallback={Loading}><CaregiverApp /></Suspense>;
  return <Landing />;
}
