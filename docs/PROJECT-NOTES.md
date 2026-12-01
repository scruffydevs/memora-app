# Memora: project notes

Team Larp, wHACKiest 2026. These notes say what Memora is, what is built, what is not, and how it protects privacy. They are written to be honest about the line between the two.

## What Memora is
An adaptive personal memory layer for people with early Alzheimer's and their caregivers. It collects what the patient says and what their family and carers know, organises it into a memory the patient can ask about, and supports gentle recall practice. A human always decides what Memora is allowed to remember.

**It is a prototype.** It uses synthetic or volunteer data only. It is not a medical device, makes no diagnosis, and face recognition is an unverified prototype, not a safety system.

## Who uses it
- **Patient:** a voice-first app (Android shell around the web app): talk, reminders, vault, family and people webs, their own data.
- **Caregivers:** review what Memora learned, manage people, safe zones and reminders.
- **Memora team (admin):** onboarding, consent, settings, and the "how Memora works" views.

## What is built
- **Memory engine:** provenance, lifecycle (versions, forgetting), privacy tiers 0/1/2, ranking by match, trust, recency and feedback. What the patient says becomes a candidate that a caregiver confirms or rejects.
- **Grounded answers:** every fact cites a memory, diary line or person. No citation means "I don't know". The voice layer never contradicts the patient.
- **Voice (ElevenLabs):** speech-to-text and text-to-speech, per-patient voice settings, live captions while speaking.
- **Recall practice:** Memora waits, nudges only after a team-set waiting time (adapted per person), and a nudge can quote a recent shared moment with the name removed.
- **Camera view (stands in for smart glasses):** on-device face marking and matching against stored photos of people who agreed. A face that matches no one leaves one encrypted snapshot as a blank "New person" card for a caregiver to name or reject.
- **Conversation under the person in view:** while the camera is on, spoken phrases are transcribed (the sound is not kept) and written in the diary under that person. What is learned waits for a caregiver.
- **People web and Family web:** people noticed in the diary become entities that grow with each new mention.
- **Remind tab:** belongings, things to remember, to-dos and appointments, sorted from diary lines and what the camera sees.
- **Safe zones:** Google Map zones with caregiver alerts.
- **Captured tab:** what the voice and camera produced and what each became in memory.
- **Other:** onboarding, encrypted photos, consent controls, Health Connect data (consent-gated), a Capacitor Android app that opens the live patient app.

## What is not built
- Real Meta smart-glasses integration (the phone camera stands in).
- Push notifications and emergency-contact escalation for safe-zone alerts; background geofencing.
- Memory album with Google Photos Picker; embedding-based semantic search.
- A formal security audit.

## How privacy is protected
- **Roles and consent on the API:** admin, caregiver and patient get only their routes; patients are read-only except for a short list; every patient record is access-checked; camera, voice and photo features each need consent, and withdrawing consent deletes the data.
- **Tiers:** Tier 0 (identity, medical, photos, live sensor data) never leaves the vault. Tier 1 is masked first. Tier 2 is sent as written.
- **Chunking:** a model sees only a few small, relevant, labelled chunks per question, within a character budget, never the whole record.
- **Masking (the Gate):** names, places, dates, emails and phone numbers become placeholders before any model call, and are restored inside the vault.
- **Citations and receipts:** an answer is accepted only if it cites what was sent; every outbound request is recorded in a receipt.
- **Secrets stay on the server:** the phone gets only single-use tokens.
- **Honest limits:** masking is rule-based, so an unusual name can slip through; voice audio goes to ElevenLabs unmasked; there is no formal audit yet.

## Tech
Node 20 and Express, PostgreSQL, React 18 with Vite and Tailwind, node:test (the suite passes), Capacitor Android shell, ElevenLabs for voice, an optional OpenRouter model for reading and answering, Google Maps for safe zones. Runs on DeployGrid at memora-app.deploygrid.net.

## Settings it needs (set as environment variables, never committed)
`ELEVENLABS_API_KEY`, `PHOTO_ENC_KEY`, `OPENROUTER_API_KEY`, `GOOGLE_MAPS_API_KEY`.

## wHACKiest tooling
Git hooks in `.githooks/` classify staged changes and enforce the nine commit prefixes. `.github/workflows/personalized-readme.yml` proposes a README through a review pull request; it needs the `OPENROUTER_API_KEY` repository secret and has not been run yet.
