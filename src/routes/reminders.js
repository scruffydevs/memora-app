import { Router } from 'express';
import { q } from '../db.js';
import { wrap, str } from '../util.js';
import { audit } from '../auth.js';
import { syncReminders, readReminders, addReminder, whereIs } from '../reminders.js';

const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id, guardResource on /reminders/:id)
const KINDS = ['belonging', 'remember', 'todo', 'appointment'];

// The Remind tab. Asking for it first reads any diary lines not yet read, so what was just said is already there.
r.get('/patients/:id/reminders', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  await syncReminders(id);
  res.json(await readReminders(id));
}));

// "Where did I leave my keys?", answered from what they said or the glasses saw. The Remind tab's own search box uses this.
r.post('/patients/:id/reminders/ask', wrap(async (req, res) => {
  const id = Number(req.params.id);
  await syncReminders(id);
  const out = await whereIs(id, String(req.body?.question || ''));
  res.json(out ? (out.found ? { found: true, answer: out.said, place: out.place, ago: out.ago, source: out.source_kind } : { found: false, answer: `I do not know where your ${out.item} is yet. Tell me when you put it down and I will remember.` }) : { found: false, answer: 'Ask me where you left something, for example: where did I leave my glasses?' });
}));

// Added by hand (the team or a caregiver).
r.post('/patients/:id/reminders', wrap(async (req, res) => {
  const b = req.body || {};
  const item = str(b.item, 60); if (!item || !KINDS.includes(b.kind)) return res.status(400).json({ error: 'item_and_kind_required' });
  await addReminder(Number(req.params.id), { kind: b.kind, item, place: str(b.place, 80) || null, detail: str(b.detail, 200) || null, when_text: str(b.when, 60) || null }, { kind: 'team' });
  res.status(201).json(await readReminders(Number(req.params.id)));
}));

// Where the smart glasses report what they saw ("keys, on the kitchen table"). Until the glasses are connected, the phone camera or the team sends it.
r.post('/patients/:id/reminders/seen', wrap(async (req, res) => {
  const b = req.body || {};
  const item = str(b.item, 60); const place = str(b.place, 80);
  if (!item || !place) return res.status(400).json({ error: 'item_and_place_required' });
  const ts = b.ts && !Number.isNaN(Date.parse(b.ts)) ? new Date(b.ts).toISOString() : null;
  await addReminder(Number(req.params.id), { kind: 'belonging', item, place, detail: null, when_text: null }, { kind: 'glasses', ts });
  res.status(201).json(await readReminders(Number(req.params.id)));
}));

const decide = (status) => wrap(async (req, res) => {
  const row = (await q('UPDATE reminders SET status=$2, decided_by=$3 WHERE id=$1 RETURNING id, patient_id', [Number(req.params.id), status, req.user.name])).rows[0];
  await audit(req.user.id, `reminder_${status}`, row.patient_id, `#${row.id}`);
  res.json({ id: row.id, status });
});
r.post('/reminders/:id/done', decide('done'));
r.post('/reminders/:id/dismiss', decide('dismissed'));

export default r;
