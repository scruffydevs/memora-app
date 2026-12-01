# Memora: project notes

Team Larp, wHACKiest 2026.

**What it is.** An adaptive personal memory layer for people with early Alzheimer's and their caregivers. It organises what the patient says and what family and carers know into a memory the patient can ask about, and supports gentle recall practice. A person always decides what Memora may remember.

**Prototype only.** Synthetic or volunteer data. Not a medical device, no diagnosis, and face recognition is unverified.

## Built
- Memory engine with provenance, versions, privacy tiers 0/1/2, and ranking. What the patient says waits for a caregiver to confirm.
- Cited answers only ("I don't know" otherwise); the voice never contradicts the patient.
- ElevenLabs voice: speech to text, text to speech, per-patient settings.
- Recall practice: waits, nudges only after a team-set delay (adapted per person).
- Camera view standing in for smart glasses: on-device face matching against photos of people who agreed. An unknown face becomes a blank "New person" card with one encrypted snapshot, for a caregiver to name or reject. Conversation heard meanwhile is saved as words under that person.
- People web, Family web, Remind tab, safe zones, Captured tab, onboarding, encrypted photos, Android app.

## Not built
Real Meta glasses, push alerts and escalation, background geofencing, Google Photos album, semantic search, security audit.

## Privacy
- Roles, per-patient access checks and consent on every route; withdrawing consent deletes the data.
- Tier 0 (identity, medical, photos, sensor data) never leaves the vault; Tier 1 is masked first.
- A model sees only a few small labelled chunks per question, with names, places, dates and contact details masked, and answers must cite them.
- Every outbound request is recorded in a receipt; keys stay on the server.
- Limits: masking is rule-based; voice audio goes to ElevenLabs unmasked.

## Tech
Node/Express, PostgreSQL, React/Vite/Tailwind, Capacitor, ElevenLabs, optional OpenRouter, Google Maps. Keys (`ELEVENLABS_API_KEY`, `PHOTO_ENC_KEY`, `OPENROUTER_API_KEY`, `GOOGLE_MAPS_API_KEY`) are environment variables, never committed.
