import React, { Suspense, lazy } from 'react';
import { usePath } from './router.jsx';
import { APP_MODE } from './api.js';
import Landing from './Landing.jsx';

// The Android app (APP_MODE) is the patient's section only: sign in with the patient code and PIN, then talk to Memora
// (the one-button Voice Diary) and see their own vault, family web and data. Caregivers and the Memora team use the website:
// "/caregiver" is for caregivers (read the patient file, log) and "/admin" is the Memora team (profiling, accounts, and the
// backend showcase at "/admin/showcase"). Neither is part of the app's bundle.
const AdminApp = APP_MODE ? null : lazy(() => import('./AdminApp.jsx'));
const CaregiverApp = APP_MODE ? null : lazy(() => import('./CaregiverApp.jsx'));
const PatientApp = lazy(() => import('./PatientApp.jsx')); // the patient's own section: code + PIN

const Loading = <div className="p-10 text-muted">Loading…</div>;

export default function App() {
  const path = usePath();
  if (APP_MODE) return <Suspense fallback={Loading}><PatientApp path="/patient" /></Suspense>;
  if (path === '/admin' || path.startsWith('/admin/')) return <Suspense fallback={Loading}><AdminApp path={path} /></Suspense>;
  if (path === '/patient' || path.startsWith('/patient/')) return <Suspense fallback={Loading}><PatientApp path={path} /></Suspense>;
  if (path === '/caregiver' || path.startsWith('/caregiver/')) return <Suspense fallback={Loading}><CaregiverApp /></Suspense>;
  return <Landing />;
}
