import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient, rateLimit } from '../auth.js';
import { record } from '../activity.js';
import { openRouterEnabled } from '../llm.js';
import { encryptionReady, encrypt, decrypt } from '../crypto.js';
import { enrolled, whoIsInView } from '../vision.js';
import { startRecallFor } from '../recall.js';
import { voiceEnabled, transcribe } from '../voice.js';
import { sttLanguage, cleanHeard } from '../language.js';
import { linkNewPerson, undoMerge, resolvePerson } from '../identity.js';
import { engine } from '../memory/engine.js';
import { syncAcquaintances } from '../acquaintances.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id)
const FRAME = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

// The camera view needs its own agreement, switched on by the team in onboarding: pictures of the room are sent to an AI model.
const consented = async (id) => (await q('SELECT answers FROM patient_intake WHERE patient_id=$1', [id])).rows[0]?.answers?.['consent.camera'] === true;

const voiceConsented = async (id) => (await q('SELECT answers FROM patient_intake WHERE patient_id=$1', [id])).rows[0]?.answers?.['consent.voice'] === true;

r.get('/patients/:id/vision/status', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  const team = req.user.role === 'admin';
  res.json({
    consent: await consented(id), listen: voiceEnabled() && (await voiceConsented(id)), snapshots: encryptionReady(), ai_available: openRouterEnabled() && encryptionReady(), enrolled: (await enrolable(id)).length,
    // for the demo, the team can say who has walked in; the patient's own screen never offers this
    people: team ? (await q("SELECT id, name FROM contacts WHERE patient_id=$1 AND circle IN ('close','carer','other') ORDER BY name", [id])).rows : [],
  });
}));

// The people the phone can learn to recognise: they agreed (consent noted), have a stored photo, and are not someone who has passed away.
// Only ids are listed here; the photos themselves come from the encrypted photo store, and the phone turns each into a fingerprint in memory.
async function enrolable(id) {
  const rows = (await q(`SELECT c.id AS contact_id, c.relationship, MAX(p.id) AS photo_id FROM contacts c JOIN photos p ON p.contact_id=c.id
                          WHERE c.patient_id=$1 AND c.consent_noted GROUP BY c.id, c.relationship ORDER BY c.id`, [id])).rows;
  return rows.filter((x) => !/\b(late|passed away|passed|deceased)\b/i.test(x.relationship || '')).map((x) => ({ contact_id: x.contact_id, photo_id: x.photo_id }));
}
r.get('/patients/:id/vision/enrol', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id))) return res.status(403).json({ error: 'camera_consent_required' });
  res.json(await enrolable(id));
}));

// One look. Body: { contact_id } when the phone itself recognised someone (the pictures stay on the phone), { frame } for the AI-model path,
// or (the team only, for the demo) { simulate_contact_id }.
// If someone the patient knows is in view, recall practice starts quietly. Nothing is stored from the frame.
r.post('/patients/:id/vision/seen', requireTeamOrPatient, rateLimit((req) => `vision|${req.user.id}`, { max: 40, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id))) return res.status(403).json({ error: 'camera_consent_required' });
  const team = req.user.role === 'admin';
  const trace = [];
  let contactId = null; let simulated = false;

  if (req.body?.contact_id) { // recognised on the phone: only the person's number arrives, never a picture
    contactId = Number(req.body.contact_id);
    if (!(await enrolable(id)).some((x) => x.contact_id === contactId)) return res.status(422).json({ error: 'not_recognisable' });
    trace.push('Recognised on the phone: a face fingerprint matched a stored photo (no picture was sent)');
  } else if (team && req.body?.simulate_contact_id) { contactId = Number(req.body.simulate_contact_id); simulated = true; trace.push('Simulated: the team says this person has walked into view (no camera used)'); }
  else {
    const frame = String(req.body?.frame || '');
    if (!FRAME.test(frame)) return res.status(400).json({ error: 'frame_required' });
    if (frame.length > 600_000) return res.status(413).json({ error: 'too_large' });
    if (!openRouterEnabled() || !encryptionReady()) return res.status(503).json({ error: 'vision_not_available' });
    const people = await enrolled(id);
    if (!people.length) return res.status(422).json({ error: 'no_reference_photos' });
    try { contactId = (await whoIsInView(id, frame, people)).contactId; } catch { return res.status(422).json({ error: 'vision_failed' }); }
    trace.push(contactId ? 'A person the patient knows was recognised in the camera view' : 'Nobody the patient knows is clearly in view');
  }
  if (!contactId) return res.json({ recognised: false, recall: { active: false }, ...(team ? { trace } : {}) });

  const out = await startRecallFor(id, contactId);
  const name = out.contact?.name;
  if (out.started) { trace.push(`${name} is in view: Memora says nothing and lets them try to place ${name.split(' ')[0]}`, `If they do not, the first nudge comes after ${out.wait_seconds}s (the team set ${out.base_seconds}s${out.extra ? `, adapted ${out.extra > 0 ? '+' : ''}${out.extra}s for this person from how it has gone` : ''})`); record('voice', id, 'Recall practice started: someone the patient knows came into view'); }
  else trace.push({ off: 'Recall help is switched off', unknown_person: 'That person is not in People', passed: `${name} has passed away: no recall practice (nothing is said)`, already: `Still waiting on ${name}: nothing new to do`, recent: `${name} was seen a moment ago: not starting again` }[out.reason] || 'Nothing to do');
  res.json({ recognised: true, recall: { active: Boolean(out.started || out.reason === 'already'), started: Boolean(out.started), wait_seconds: out.wait_seconds ?? null }, simulated, ...(team ? { trace, person: name ?? null } : {}) });
}));

// A face the phone could not match with anyone, seen more than once. Only a count for the day is kept, never a picture.
r.post('/patients/:id/vision/unknown', requireTeamOrPatient, rateLimit((req) => `unknown|${req.user.id}`, { max: 30, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id))) return res.status(403).json({ error: 'camera_consent_required' });
  const row = (await q(`INSERT INTO unknown_faces (patient_id, day, seen) VALUES ($1, now()::date, 1) ON CONFLICT (patient_id, day) DO UPDATE SET seen = unknown_faces.seen + 1 RETURNING seen`, [id])).rows[0];
  res.json({ seen_today: row.seen });
}));
// One small snapshot of that face, kept encrypted and held as a blank "New person" card in the people web. It is never used to recognise anyone
// until a caregiver names them, notes their agreement and adds a photo in People. A caregiver can reject it, which deletes the snapshot.
const SNAP = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;
const MAX_WAITING = 5;
r.post('/patients/:id/vision/snapshot', requireTeamOrPatient, rateLimit((req) => `snap|${req.user.id}`, { max: 12, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id))) return res.status(403).json({ error: 'camera_consent_required' });
  if (!encryptionReady()) return res.status(503).json({ error: 'photo_encryption_not_configured' });
  const m = SNAP.exec(req.body?.image || '');
  if (!m) return res.status(400).json({ error: 'a jpeg snapshot is required' });
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 200_000) return res.status(413).json({ error: 'snapshot too large' });
  const waiting = (await q("SELECT count(*)::int AS n FROM acquaintances WHERE patient_id=$1 AND snapshot_id IS NOT NULL AND status='noticed'", [id])).rows[0].n;
  if (waiting >= MAX_WAITING) return res.json({ saved: false, reason: 'enough_waiting' });
  const { iv, data } = encrypt(buf);
  const snap = (await q("INSERT INTO face_snapshots (patient_id, mime, iv, data) VALUES ($1,'image/jpeg',$2,$3) RETURNING id", [id, iv, data])).rows[0];
  const n = (await q("SELECT COALESCE(MAX(substring(name from '[0-9]+$')::int), 0)::int + 1 AS n FROM acquaintances WHERE patient_id=$1 AND name ~ '^New person [0-9]+$'", [id])).rows[0].n;
  const a = (await q(`INSERT INTO acquaintances (patient_id, name, name_key, relation_hint, first_seen, last_seen, status, snapshot_id)
                        VALUES ($1,$2,$3,'seen by the camera', now(), now(), 'noticed', $4) RETURNING id`, [id, `New person ${n}`, `new-person-${n}-${snap.id}`, snap.id])).rows[0];
  await q('UPDATE face_snapshots SET acquaintance_id=$2 WHERE id=$1', [snap.id, a.id]);
  record('vision', id, 'A face matching no one was seen more than once; one snapshot is held for a caregiver to review (name and agreement first)');
  res.status(201).json({ saved: true, acquaintance_id: a.id, name: `New person ${n}` });
}));

// What was said while the camera was on, as words only (the sound is never kept): the live transcript on the phone sends each finished phrase.
// It is written in the diary as a line "Talking with <who>: ...", so it builds under that person in the people web, and the memory engine reads it
// like any diary line: whatever it learns waits for a caregiver to confirm. It needs both the camera and the voice agreement.
r.post('/patients/:id/vision/heard', requireTeamOrPatient, rateLimit((req) => `heard|${req.user.id}`, { max: 90, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id)) || !(await voiceConsented(id))) return res.status(403).json({ error: 'camera_and_voice_consent_required' });
  // A finished phrase arrives as a short clip and is heard by the same transcriber the voice agent uses, told the patient's language. The clip is
  // not kept. (Typed text is accepted too, for the demo.) Stutters, mis-hearings and single sounds are dropped.
  const lang = await sttLanguage(id);
  let text = '';
  if (typeof req.body?.audio === 'string') {
    const m = /^data:(audio\/[a-z0-9.+-]+)(?:;codecs=[a-z0-9.,+-]+)?;base64,([A-Za-z0-9+/=]+)$/i.exec(req.body.audio);
    if (!m) return res.status(400).json({ error: 'audio_required' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 1_500_000) return res.status(413).json({ error: 'too_large' });
    if (!voiceEnabled()) return res.status(503).json({ error: 'voice_unavailable' });
    try { text = await transcribe(buf, m[1], { language: lang }); } catch { return res.status(422).json({ error: 'could_not_hear' }); }
  } else text = String(req.body?.text || '');
  text = cleanHeard(text.slice(0, 800), lang).slice(0, 600);
  if (!text) return res.json({ saved: false, reason: 'not_speech' });
  let who = null; let contactId = null; let acqId = null;
  if (req.body?.contact_id) {
    const c = (await q('SELECT id, name FROM contacts WHERE id=$1 AND patient_id=$2', [Number(req.body.contact_id), id])).rows[0];
    if (c) { who = c.name; contactId = c.id; }
  } else if (req.body?.acquaintance_id) {
    acqId = await resolvePerson(id, req.body.acquaintance_id); // a card since joined to someone else leads to who it is now
    const a = acqId ? (await q("SELECT name FROM acquaintances WHERE id=$1 AND patient_id=$2 AND status <> 'dismissed'", [acqId, id])).rows[0] : null;
    if (a) who = a.name;
  }
  const line = who ? `Talking with ${who}: ${text}` : text;
  const row = (await q("INSERT INTO entries (patient_id, ts, text, source, tier) VALUES ($1, now(), $2, 'glasses', 1) RETURNING id", [id, line])).rows[0];
  if (contactId) await q('INSERT INTO entry_contacts (entry_id, contact_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [row.id, contactId]);
  record('vision', id, `A phrase heard while the camera was on was written in the diary${who ? ' under the person in view' : ''}; what is learned from it waits for a caregiver`);
  // only a phrase with something in it is read for memories; "Hello" or "OK" would only add noise to the review queue
  if (text.split(/\s+/).length >= 5) void engine.onEntrySaved(row.id, 'patient');
  // Greeted by name while a blank "New person" card was in view: that face is that person (see src/identity.js)
  const merged = acqId ? await linkNewPerson(id, acqId, text).catch(() => null) : null;
  if (merged) record('vision', id, 'A greeting by name showed that a new face is someone already known: the two were joined, and a caregiver can undo it');
  void syncAcquaintances(id).catch(() => {});
  res.status(201).json({ saved: true, with: merged ? merged.to.name : who, text, ...(merged ? { merged_to: merged.to } : {}), ...(acqId ? { acquaintance_id: merged ? merged.to.id : acqId } : {}) });
}));

// The faces the phone can tell apart across sessions: every photo held for a person in the people web (a new face or a joined one). The phone turns
// each into a fingerprint in memory, as it does for People photos, so nothing but the photos already stored is needed.
r.get('/patients/:id/vision/faces', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id))) return res.status(403).json({ error: 'camera_consent_required' });
  res.json((await q("SELECT f.id AS snapshot_id, a.id AS acquaintance_id, a.name FROM face_snapshots f JOIN acquaintances a ON a.id=f.acquaintance_id WHERE f.patient_id=$1 AND a.status <> 'dismissed' ORDER BY f.id", [id])).rows);
}));
r.get('/patients/:id/vision/faces/:sid/image', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await consented(id))) return res.status(403).json({ error: 'camera_consent_required' });
  const p = (await q('SELECT mime, iv, data FROM face_snapshots WHERE id=$1 AND patient_id=$2', [Number(req.params.sid), id])).rows[0];
  if (!p) return res.status(404).json({ error: 'not_found' });
  res.set('Content-Type', p.mime).set('Cache-Control', 'private, no-store').send(decrypt(p.iv, p.data));
}));

// A caregiver can undo a join Memora made from a greeting.
r.post('/patients/:id/vision/merge/:mid/undo', (req, res, next) => (req.user?.role === 'patient' ? res.status(403).json({ error: 'forbidden' }) : next()), wrap(async (req, res) => {
  const ok = await undoMerge(Number(req.params.id), Number(req.params.mid));
  if (!ok) return res.status(404).json({ error: 'not_found' });
  void syncAcquaintances(Number(req.params.id)).catch(() => {});
  res.json({ undone: true });
}));

const staffOnly = (req, res, next) => (req.user?.role === 'patient' ? res.status(403).json({ error: 'forbidden' }) : next());
r.get('/patients/:id/vision/snapshot/:sid', staffOnly, wrap(async (req, res) => {
  const p = (await q('SELECT mime, iv, data FROM face_snapshots WHERE id=$1 AND patient_id=$2', [Number(req.params.sid), Number(req.params.id)])).rows[0];
  if (!p) return res.status(404).json({ error: 'not_found' });
  res.set('Content-Type', p.mime).set('Cache-Control', 'private, no-store').send(decrypt(p.iv, p.data));
}));

// Give the new person a name. Their agreement and photo are then added in People, as for anyone else.
r.post('/patients/:id/vision/snapshot/:sid/name', staffOnly, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (name.length < 2) return res.status(400).json({ error: 'a name is required' });
  const key = name.toLowerCase();
  if ((await q('SELECT 1 FROM acquaintances WHERE patient_id=$1 AND name_key=$2', [id, key])).rows.length) return res.status(409).json({ error: 'name_in_use' });
  const old = (await q('SELECT name FROM acquaintances WHERE patient_id=$1 AND snapshot_id=$2', [id, Number(req.params.sid)])).rows[0]?.name;
  const row = (await q("UPDATE acquaintances SET name=$3, name_key=$4, status='confirmed', decided_by=$5, decided_at=now() WHERE patient_id=$1 AND snapshot_id=$2 RETURNING id", [id, Number(req.params.sid), name, key, req.user.name])).rows[0];
  if (!row) return res.status(404).json({ error: 'not_found' });
  // what was heard while they were "New person N" now reads under their real name
  if (old) await q("UPDATE entries SET text = replace(text, $2, $3) WHERE patient_id=$1 AND source='glasses' AND text LIKE $4", [id, `Talking with ${old}:`, `Talking with ${name}:`, `Talking with ${old}:%`]);
  void syncAcquaintances(id).catch(() => {});
  res.json({ id: row.id, name });
}));

r.get('/patients/:id/vision/unknown', wrap(async (req, res) => res.json({ seen_today: (await q('SELECT seen FROM unknown_faces WHERE patient_id=$1 AND day=now()::date', [req.params.id])).rows[0]?.seen ?? 0 })));

export default r;
