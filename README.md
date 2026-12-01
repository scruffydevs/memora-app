# memora-app

Memora: an adaptive memory layer for early-stage Alzheimer's. This repo is the working app: API, caregiver web app and database schema.

**Prototype. Synthetic data only.** Never load real patient data. Design documents live in the separate `memora` repo.

## Two areas

| URL | Who | What they do |
| --- | --- | --- |
| `/` | Anyone | Chooses an area |
| `/admin` | The Memora team | Creates patient accounts and **does the profiling**: patient file, people, medicines, consent, photos. Connects and changes caregivers. Can read the logs |
| `/caregiver` | Caregivers | Reads the **patient file (read-only)** and logs: log arena, behaviour, logs. Cannot edit the profile |
| `/patient` | The patient, or family | The patient's own section. Signs in with the **patient code and a PIN** the team sets (Connections tab). Shows the **Vault** (everything as linked notes), the approved portfolio, their data, and **how Memora works** (a live feed of what the server does for them, how data flows into the memory engine, and a memory search with scores and reasons). Read-only, except they can confirm or reject what is waiting for review. The team opens it for any patient with "Open the patient's view" |

The Android app (`mobile/`) is for **caregivers only**. The team console and the patient section are not in its bundle, and team accounts cannot sign in from the app (the server refuses them); they use the website.

The split is enforced by the server, not just hidden in the interface.

## Memory engine (Memora Core, milestone 1)

Our own memory engine, in `src/memory/`. It turns what the app already holds into small, dated, sourced **memories** about one patient, and finds them again. No AI model is involved yet: fixed rules do the work.

- **A memory** has a kind, a plain-words text, a validity period (`valid_from`, `valid_to`), a privacy tier, a confidence, and at least one **source** (patient file, log arena, care log, or a stated reason). A memory with no source is refused.
- **Versioning:** a changed fact supersedes the old memory. The old one is closed, not erased, so `asOf` can answer "what was true then".
- **Forgetting:** retracting a memory blanks the words of every version and removes its sources. Only a note that it was retracted remains. Deleting a log or observation forgets what was derived from it.
- **Tiers:** 0 is the strictest (never sent to an AI model), 1 is masked, 2 is as written. A memory takes the strictest tier among its sources. Search for model use (`forModel`) never returns Tier 0.
- **Derivation:** profile fields, log arena observations and care logs become memories when saved. `POST /api/patients/:id/memories/rebuild` repairs or backfills and is safe to repeat.
- **API:** `GET /api/patients/:id/memories` (filters `q`, `kind`, `status`, `asOf`), `POST .../memories/search`, `GET /api/memories/:id/history`. The team can add, edit (a new version) and retract. Caregivers can read.
- **Admin:** the **Memory** tab shows each memory, its tier and sources, its history, and lets the team correct or forget it.
- **Switch off:** `MEMORY_ENGINE=off` stops derivation. Saves still work.

Not built yet: free-text extraction with a local model, embeddings and hybrid ranking, feedback, and using memories in Ask Memora. Those are the later milestones in the plan.

## Live data

The **Live** tab shows near-real-time readings from three kinds of source:

| Source | What it sends | Needs |
| --- | --- | --- |
| Phone sensors | Movement and location from the phone's browser | Chrome on Android, the `https` address, location permission |
| Bluetooth heart-rate device | Heart rate from a strap or a watch that shares it | Chrome or Edge with Web Bluetooth (not Safari or iPhone) |
| Simulator | Made-up readings, labelled as not a real person | Nothing, a fallback for demos |

Samples go to `POST /api/patients/:id/live/samples` and come back to every open dashboard over a Server-Sent Events stream (`GET /api/patients/:id/live`). `GET .../live/state` returns the last minutes, a plain summary, devices, and how far the phone is from the patient's **places**.

- **Consent first:** wearable data is off by default. The Memora team switches it on under Consent. Turning it off deletes all live samples and devices.
- **Tier 0:** live samples are never read by the question-answering code or sent to a model. A test checks this.
- **Places:** the team adds Home and other places with coordinates under Places (there is a "use my current location" button). The Live tab shows "At Home" or "120 m from Home".
- **Phone geofencing:** in the Android app, a patient can explicitly start **Place recognition**. While the app stays open, it sends foreground GPS points and Memora records only named-place transitions such as **Entered Home** or **Left the pharmacy**. It does not request background location.
- **Not real health data in the demo:** use a volunteer's own device with their agreement, never a patient's.
- Google Fit is not used: its APIs are closed to new apps and end in 2026.

## How accounts work

1. The Memora team (admin) signs in and **creates the patient account**. It gets a patient code like `MP-4F7K2X`.
2. The admin generates a **one-time connection code** (valid 7 days, stored only as a hash).
3. The caregiver **creates their own account**, signs in, and enters the code. That connects them, and the patient's dashboard opens.
4. A caregiver sees **only** the patients they are actively connected to. Every API request is checked.
5. When caregivers change, the admin (or the caregiver) ends the connection. **History stays with the patient**: the next caregiver sees the profile, logs and who wrote what.

Passwords use scrypt, sessions are httpOnly cookies, logins are rate limited, and connections, codes and resets are written to an audit log.

## What exists

- **Caregiver section** (web app): patient profile (who they are, character, what helps, triggers), people with consent-based photos, behaviour log with a descriptive summary, care logs, and a privacy and consent page.
- **API** (Node, Express, PostgreSQL): profile, people, logs, behaviour summary, encrypted photos, notes, and a first version of the privacy gateway ("the Gate") with receipts.
- **Not built:** face recognition, the clinician report, voice and glasses capture, the baseline model.

## Layout

```
src/         API (Express)
migrations/  SQL migrations, run automatically on start
scripts/     seed.js (synthetic persona), leaktest.js
web/         React + Tailwind caregiver app (built to web/dist, served by the API)
```

## Configuration (environment variables)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the first admin (the Memora team) on start, only if that email does not exist yet. Password needs 10+ characters |
| `PHOTO_ENC_KEY` | 64 hex characters. Encrypts stored photos (AES-256-GCM). Without it, photo upload is refused |
| `DEEPSEEK_API_KEY` | Optional, for Ask Memora. Synthetic data only |
| `PORT` | HTTP port (default 3000) |
| `DATABASE_SSL` | `true` if the database requires SSL |

Generate a key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

Never commit `.env`.

## Run

```
npm install
npm run build        # installs and builds web/ into web/dist
npm start            # runs migrations, then serves API and web
npm run seed         # loads the synthetic persona (8 weeks of life, planted change)
npm run leaktest     # checks no names, places or dates would leave the vault
npm test             # access-rule tests against an in-memory Postgres (no database needed)
```

Reset a password: `EMAIL=someone@example.com NEW_PASSWORD='a long password' npm run set-password`

For web development: `npm --prefix web run dev` (proxies `/api` to `http://localhost:3000`).

## Deploy

Build command `npm run build`, start command `npm start`. The API serves the built web app, so one app is enough.

## Principles

Descriptive, never diagnostic. Photos are encrypted, consent-gated and not used for recognition. Anything sent to a model goes through the Gate, is masked, and is logged as a receipt.

## Patient onboarding and the portfolio

New patients go through a card-by-card onboarding in the team console (`/admin/patients/:id`, tab **Onboarding**): about them, profile photo,
language, their story, diagnosis (as told by the doctor), memory and thinking, daily living, health, mood and behaviour, safety, routine, people and
support, consent, and one last card. The questions are in `shared/intake.js` (used by the server and the web app); the important ones are marked.
Answers save a card at a time and fill in the patient file. The last step writes the **portfolio**: a plain-language file for the family, carers
and doctors. Every line must cite the answers it comes from (a line that cites nothing is dropped), the team approves each version, and carers only
see the approved one.

The portfolio is written by an AI model through OpenRouter when `OPENROUTER_API_KEY` is set (model `OPENROUTER_MODEL`, default
`anthropic/claude-haiku-5.5`), and by a plain template without one. Names, places and dates are masked first (the Gate, plus a rule that masks capitalised words
in free text), the exact text sent is kept as a receipt, and the names are restored in the reply. Set `PORTFOLIO_AI=off` to switch the AI writer off.
Prototype: synthetic or volunteer data only.

## The adaptive memory layer (Memora Core, milestone 2)

Our own memory engine, with the useful ideas of tools like Mem0 and the safety a patient file needs. Everything lives in `src/memory/`.

- **Ingest.** Diary text (a patient's words or a caregiver's note) is read by a model into a few short statements. Names are masked first, every
  statement must be mostly made of the note's own words, and each is compared with what is already known: new, already known (strengthened), or in
  conflict (for example "dislikes coffee" next to "likes coffee").
- **Who is trusted.** A caregiver's or the team's note is added as a memory. What a **patient** says becomes a **candidate** that waits for a person to
  confirm or reject it (Memory tab, "To review"). Candidates are never used in answers, and a rejected statement is not proposed again.
- **Context.** `engine.context()` gives an assistant the memories for a question, ranked by match x trust x recency x use x feedback, with the reasons.
  Events fade with age, preferences do not. How to talk with them is always included. Tier 0 is never included.
- **Feedback.** "helpful", "unhelpful", "wrong" and "confirmed" change the ranking; "wrong" takes a memory out of use. Memories cited in an answer rise a little.
- **Answers.** `/api/ask` now draws on this context (and diary entries), cites memories as `[M12]`, and still answers "I don't know." without a valid citation.
- **Without an AI key** nothing is read from the diary (it still saves). Embeddings and meaning-based search are the next milestone.
- The patient section (`/patient`, "How Memora works") shows the ranked context with scores and reasons; the team view of it also has a "Teach the memory engine" box.

## The vault view (patient section)

The **Vault** tab of the patient section shows everything Memora holds about one patient the way Obsidian shows a person's notes: an explorer (people, places, medicines,
memories, diary entries, care logs, log arena notes), the selected note with what it **links to** and what **links back** to it, and a graph of
all of it. Memories link to the person, place or medicine they are about and to the diary entry, log or patient file they were read from;
diary entries link to the people they mention. Green notes are statements waiting for review (confirm or reject them from the note).
Click a note in the list or the graph, filter by kind, or show only the notes within 1 to 3 links of the selected one. It shows full text and tiers, so it is open only to the patient it is about and to the team.


## The patient section and who can do what

A patient is a user with role `patient`, tied to exactly one patient record. They sign in at `/patient` with the patient code and a PIN (4 to 8 digits, a hash is stored, the PIN is shown once). Wrong guesses are slowed per code and per address. The API, not just the screens, keeps a patient to their own record, makes everything but memory review read-only for them, and closes the team and caregiver routes to them. A new PIN, or switching sign-in off, signs the patient out everywhere.

## The family web (patient section, "Family web" tab)

A playground, on sample data for now: the people in a patient's life as a family tree (generations in rows, couples joined, the care circle
alongside), with the things that connect them (a garden, a song, a Sunday) as small themes. **Add a person** to the selected one and they are
placed in the right generation and joined to who they would be connected to (a child joins both parents, a sibling joins the same parents).
**Ask the web** a question and a glow spreads from what the question touches along the links, weaker with every step (spreading activation).
What lights up is the pool of context an AI model would be given, shown as a ranked list with the path each item was reached by, and as the text
the model would receive. Added people are not saved yet, and the sample is not read from the patient's records; both come with the memory layer.
The logic is in `web/src/familyWeb.js` (pure and tested in `test/family.test.js`).
