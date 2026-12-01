# Memora — Project Brief

## Problem
People experiencing early Alzheimer's may have difficulty remembering personal experiences, routines, preferences and important information. Caregivers can also struggle to maintain consistent, trustworthy context about the person.

## Proposed solution
Memora is an adaptive personal memory layer designed to help people with early Alzheimer's and their caregivers preserve, organise and retrieve meaningful personal context.

The prototype uses synthetic or volunteer data only. It is not a diagnostic tool or a clinical decision-making system.

## Intended users
- Patients (a voice-first patient app: diary, voice agent, reminders)
- Main caregivers and other caregivers (review, people, safe zones)
- Team administrators

## Implemented capabilities (verify against the current branch before publishing)
- Structured patient onboarding and patient profiles
- Caregiver-patient connections
- A provenance-aware memory engine with lifecycle states, privacy tiers (0/1/2) and consent controls
- Diary-based memory extraction; memories the patient speaks wait as candidates for a caregiver to confirm or reject
- Grounded answers with memory/source citations
- Family web and People web (people noticed in the diary become entities that grow with new mentions)
- Encrypted photo storage
- Voice Diary: ElevenLabs speech-to-text and text-to-speech, per-patient voice settings, live transcript while speaking
- A supportive voice layer: never contradicts the patient, tells the caregiver instead
- Recall practice: the agent waits, nudges only after a team-set waiting time (adapted per person), and a nudge may quote a recent shared moment with the name removed
- Live camera view as a stand-in for smart glasses: on-device face marking and matching against stored photos of people who agreed (prototype, not a safety system); a face matching no one leaves one encrypted snapshot, held as a blank "New person" for a caregiver to name or reject
- Remind tab: belongings, things to remember, to-dos and appointments, sorted from diary lines and what the camera sees
- Safe zones on a Google Map with caregiver alerts
- Captured tab: what the voice and camera produced and what each became in memory
- Capacitor Android application that opens the live patient app
- Consent-controlled Health Connect data integration

## Planned or not yet implemented
- Real Meta smart-glasses integration (the phone camera stands in)
- Push notifications and emergency-contact escalation for safe-zone alerts; background geofencing
- Memory album using Google Photos Picker
- Embedding-based semantic search

## Safety and limitations
Memora is a prototype, not a medical device. It does not diagnose Alzheimer's or make clinical decisions. Face recognition and recall nudges are unverified prototypes. Do not use real patient data in hackathon demonstrations or AI prompts.
