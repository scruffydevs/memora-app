import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient } from '../auth.js';
import { ensureKnowledge, readKnowledge } from '../knowledge.js';
import { syncAcquaintances } from '../acquaintances.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id)

// The structured knowledge store for one patient. Asking for it brings it up to date first, so it is always current.
r.get('/patients/:id/knowledge', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  await syncAcquaintances(id);
  const out = await ensureKnowledge(id);
  res.json({ ...(await readKnowledge(id)), rebuilt: out.rebuilt });
}));

export default r;
