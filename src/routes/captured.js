import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { recent } from '../activity.js';

const r = Router(); // team and caregivers only; guardPatient on /patients/:id checks that a caregiver is connected to this patient

// Everything the voice (ElevenLabs) and the camera have produced for this patient, newest first, and what each became in memory.
// This only reads: nothing here can change a record.
r.get('/patients/:id/captured', wrap(async (req, res) => {
  if (req.user?.role === 'patient') return res.status(403).json({ error: 'forbidden' });
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });

  // what was heard: spoken diary lines (and anything from the glasses), with the memories read from each
  const heard = (await q("SELECT id, ts, text, source FROM entries WHERE patient_id=$1 AND source IN ('voice','glasses') ORDER BY ts DESC LIMIT 25", [id])).rows;
  const ids = heard.map((h) => h.id);
  const made = ids.length ? (await q("SELECT ms.source_id AS entry_id, m.id, m.text, m.status, m.tier FROM memory_sources ms JOIN memories m ON m.id = ms.memory_id WHERE ms.source_table='entries' AND ms.source_id = ANY($1::bigint[]) ORDER BY m.id", [ids])).rows : [];
  const lines = heard.map((h) => ({ ...h, memories: made.filter((m) => String(m.entry_id) === String(h.id)).map(({ id: mid, text, status, tier }) => ({ id: mid, text, status, tier })) }));

  // what they asked and what Memora answered, apart from the notes above
  const qa = (await q('SELECT id, ts, kind, heard, reply FROM voice_turns WHERE patient_id=$1 ORDER BY ts DESC LIMIT 15', [id])).rows;

  // the camera: recall practice, started when a known face stayed in view
  const practice = (await q('SELECT s.id, s.started_at, s.level, s.recalled, s.ended_at, c.name AS person FROM recall_sessions s LEFT JOIN contacts c ON c.id = s.target_contact_id WHERE s.patient_id=$1 ORDER BY s.started_at DESC LIMIT 15', [id])).rows;
  const fromPractice = (await q("SELECT id, text, status, tier, created_at FROM memories WHERE patient_id=$1 AND created_by='Recall practice' AND status <> 'retracted' ORDER BY created_at DESC LIMIT 15", [id])).rows;

  // new faces held for a caregiver: the photo, the name so far, and how much was heard with them
  const newcomers = (await q("SELECT id, name, snapshot_id, status, first_seen FROM acquaintances WHERE patient_id=$1 AND snapshot_id IS NOT NULL AND status <> 'dismissed' ORDER BY id DESC LIMIT 10", [id])).rows;

  // belongings the glasses or camera saw
  const seen = (await q("SELECT id, item, place, noted_at, status FROM reminders WHERE patient_id=$1 AND source_kind='glasses' ORDER BY noted_at DESC LIMIT 15", [id])).rows;

  // faces nobody matched today (a count only; nothing from the camera is kept)
  const unknown = (await q('SELECT COALESCE(SUM(seen),0) AS n FROM unknown_faces WHERE patient_id=$1 AND day = CURRENT_DATE', [id]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;

  // the live trail of what the backend did with it (counts and labels only)
  const trail = recent(60, id).filter((e) => e.kind === 'voice' || e.kind === 'vision' || /camera|face|recall|spoken|speech/i.test(e.text)).slice(-20).reverse();

  res.json({ lines, qa, newcomers, practice, from_practice: fromPractice, seen, unknown_faces_today: Number(unknown), trail });
}));

export default r;
