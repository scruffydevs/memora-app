import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient, rateLimit } from '../auth.js';
import { record } from '../activity.js';
import { openRouterEnabled } from '../llm.js';
import { encryptionReady } from '../crypto.js';
import { enrolled, whoIsInView } from '../vision.js';
import { startRecallFor } from '../recall.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id)
const FRAME = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

// The camera view needs its own agreement, switched on by the team in onboarding: pictures of the room are sent to an AI model.
const consented = async (id) => (await q('SELECT answers FROM patient_intake WHERE patient_id=$1', [id])).rows[0]?.answers?.['consent.camera'] === true;

r.get('/patients/:id/vision/status', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  const team = req.user.role === 'admin';
  res.json({
    consent: await consented(id), ai_available: openRouterEnabled() && encryptionReady(), enrolled: (await enrolable(id)).length,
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
r.get('/patients/:id/vision/unknown', wrap(async (req, res) => res.json({ seen_today: (await q('SELECT seen FROM unknown_faces WHERE patient_id=$1 AND day=now()::date', [req.params.id])).rows[0]?.seen ?? 0 })));

export default r;
