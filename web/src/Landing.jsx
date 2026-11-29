import React from 'react';
import { Link } from './router.jsx';
import { Brand } from './Auth.jsx';
import { Card } from './ui.jsx';

const AREAS = [
  ['/patient', 'MY MEMORA', 'I am the patient, or family', 'Sign in with your patient code and PIN to see your own file and everything Memora has learned.'],
  ['/caregiver', 'CAREGIVER', 'I look after someone', 'Sign in, connect with your code, read the patient file and log how they are.'],
  ['/admin', 'MEMORA TEAM', 'Team sign-in', 'Create patient accounts, complete their files and connect caregivers.'],
];

export default function Landing() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-4xl">
        <Brand />
        <div className="grid gap-5 sm:grid-cols-3">
          {AREAS.map(([to, tag, title, text]) => (
            <Link key={to} to={to} className="block"><Card className="p-6 h-full hover:border-terra transition"><p className="text-xs font-bold tracking-[0.25em] text-terra">{tag}</p><h2 className="font-display text-2xl font-bold mt-1">{title}</h2><p className="text-muted mt-2">{text}</p></Card></Link>
          ))}
        </div>
        <p className="text-xs text-muted mt-8">Memora describes what is logged. It does not diagnose.</p>
      </div>
    </div>
  );
}
