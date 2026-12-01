import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireAdmin, audit } from '../auth.js';
import { syncAcquaintances, readAcquaintances } from '../acquaintances.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id, guardResource on /acquaintances/:id)

// The people web: everyone the patient meets or talks about day to day. Asking for it brings it up to date first, so a name that was
// mentioned a moment ago is already there, and everything said about them since is gathered under them.
r.get('/patients/:id/acquaintances', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  await syncAcquaintances(id);
  res.json(await readAcquaintances(id));
}));

const decide = (status) => wrap(async (req, res) => {
  // rejecting a "new person" from the camera deletes its snapshot
  if (status === 'dismissed') await q('DELETE FROM face_snapshots WHERE id = (SELECT snapshot_id FROM acquaintances WHERE id=$1)', [Number(req.params.id)]);
  const row = (await q('UPDATE acquaintances SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1 RETURNING id, patient_id, name', [Number(req.params.id), status, req.user.name])).rows[0];
  await audit(req.user.id, `person_${status}`, row.patient_id, `#${row.id}`);
  res.json({ id: row.id, status });
});
// A person checks each one: keep (confirmed) or not a person at all (dismissed, never suggested again).
r.post('/acquaintances/:id/confirm', decide('confirmed'));
r.post('/acquaintances/:id/dismiss', decide('dismissed'));

// The team adds them to People, so they join the family web with their own photo and consent. They stay in the people web too.
r.post('/acquaintances/:id/promote', requireAdmin, wrap(async (req, res) => {
  const a = (await q('SELECT id, patient_id, name, relation_hint, contact_id FROM acquaintances WHERE id=$1', [Number(req.params.id)])).rows[0];
  if (a.contact_id) return res.json({ id: a.id, contact_id: a.contact_id });
  const c = (await q("INSERT INTO contacts (patient_id, name, relationship, circle, source) VALUES ($1,$2,$3,'other','manual') RETURNING id", [a.patient_id, a.name, (a.relation_hint || 'Friend').slice(0, 60)])).rows[0];
  await q("UPDATE acquaintances SET contact_id=$2, status='confirmed', decided_by=$3, decided_at=now() WHERE id=$1", [a.id, c.id, req.user.name]);
  await audit(req.user.id, 'person_added_to_people', a.patient_id, `#${a.id}`);
  res.status(201).json({ id: a.id, contact_id: c.id });
}));

export default r;
