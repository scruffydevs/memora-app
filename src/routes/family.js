import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient } from '../auth.js';
import { buildFamily } from '../../shared/family.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id)

// The family web, worked out from this patient's own records every time it is asked for, so it grows as they do:
// a new person, place, diary entry or memory shows up on the next look.
r.get('/patients/:id/family-web', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const patient = (await q('SELECT id, name FROM patients WHERE id=$1', [id])).rows[0];
  if (!patient) return res.status(404).json({ error: 'not_found' });
  const contacts = (await q(`SELECT c.id, c.name, c.relationship, c.designation, c.circle, c.mention,
                                    (SELECT p.id FROM photos p WHERE p.contact_id=c.id ORDER BY p.created_at DESC LIMIT 1) AS photo_id
                               FROM contacts c WHERE c.patient_id=$1 ORDER BY c.id`, [id])).rows;
  const own = (await q('SELECT id FROM photos WHERE patient_id=$1 AND contact_id IS NULL ORDER BY created_at DESC LIMIT 1', [id])).rows[0];
  const places = (await q('SELECT id, label FROM places WHERE patient_id=$1 ORDER BY id', [id])).rows;
  const prof = (await q('SELECT likes, calming FROM patient_profiles WHERE patient_id=$1', [id])).rows[0] || {};
  const memories = (await q("SELECT text, subject_type, subject_id FROM memories WHERE patient_id=$1 AND status='active' AND subject_type='contact' ORDER BY created_at DESC LIMIT 300", [id])).rows;
  const entries = (await q('SELECT id, text FROM entries WHERE patient_id=$1 ORDER BY ts DESC LIMIT 200', [id])).rows;
  const links = entries.length
    ? (await q(`SELECT entry_id, contact_id FROM entry_contacts WHERE entry_id IN (${entries.map((_, i) => `$${i + 1}`).join(',')})`, entries.map((e) => e.id))).rows : [];
  for (const e of entries) e.contacts = links.filter((l) => l.entry_id === e.id).map((l) => l.contact_id);
  res.json(buildFamily({ patient: { ...patient, photo_id: own?.id ?? null }, contacts, places, likes: prof.likes || [], calming: prof.calming || [], memories, entries }));
}));

export default r;
