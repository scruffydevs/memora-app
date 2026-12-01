import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient } from '../auth.js';
import { buildFamily } from '../../shared/family.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id)

// The family web, worked out from this patient's own records every time it is asked for, so it grows as they do:
// a new person shows up on the next look. This is deliberately a people-and-relationships view;
// diary entries, preferences and learned memories stay in their own sections of the patient file.
r.get('/patients/:id/family-web', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const patient = (await q('SELECT id, name FROM patients WHERE id=$1', [id])).rows[0];
  if (!patient) return res.status(404).json({ error: 'not_found' });
  const contacts = (await q(`SELECT c.id, c.name, c.relationship, c.designation, c.circle, c.mention,
                                    (SELECT p.id FROM photos p WHERE p.contact_id=c.id ORDER BY p.created_at DESC LIMIT 1) AS photo_id
                               FROM contacts c WHERE c.patient_id=$1 ORDER BY c.id`, [id])).rows;
  const own = (await q('SELECT id FROM photos WHERE patient_id=$1 AND contact_id IS NULL ORDER BY created_at DESC LIMIT 1', [id])).rows[0];
  res.json(buildFamily({ patient: { ...patient, photo_id: own?.id ?? null }, contacts }));
}));

export default r;
