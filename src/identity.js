import { q } from './db.js';

// When the patient greets the person in front of the camera by name ("Hi Shakti, how are you?"), that face is that person. If the face was
// a blank "New person N" card and Shakti is already known, the two are joined: the photo, and everything said with them, go under Shakti, and
// from then on that face is Shakti. It is recorded so a caregiver can see why, and undo it.
const GREETING = /^\W*(?:hi|hello|hey|oi|namaste|good\s+(?:morning|afternoon|evening))\W+([A-Za-z][a-z]{2,})\b/i;
export const greetedName = (text) => GREETING.exec(String(text || ''))?.[1] || null;
export const isNewPerson = (name) => /^New person \d+$/.test(name);

export async function linkNewPerson(patientId, fromId, phrase) {
  const name = greetedName(phrase); if (!name) return null;
  const from = (await q("SELECT id, name, snapshot_id FROM acquaintances WHERE id=$1 AND patient_id=$2 AND status='noticed' AND snapshot_id IS NOT NULL", [fromId, patientId])).rows[0];
  if (!from || !isNewPerson(from.name)) return null;
  const to = (await q("SELECT id, name FROM acquaintances WHERE patient_id=$1 AND name_key=$2 AND id <> $3 AND status <> 'dismissed' AND name !~ '^New person [0-9]+$'", [patientId, name.toLowerCase(), from.id])).rows[0];
  if (!to) return null;
  const prefixOld = `Talking with ${from.name}:`;
  const entries = (await q("SELECT id FROM entries WHERE patient_id=$1 AND source='glasses' AND text LIKE $2", [patientId, `${prefixOld}%`])).rows.map((r) => r.id);
  await q("UPDATE entries SET text = replace(text, $2, $3) WHERE patient_id=$1 AND source='glasses' AND text LIKE $4", [patientId, prefixOld, `Talking with ${to.name}:`, `${prefixOld}%`]);
  await q('UPDATE face_snapshots SET acquaintance_id=$2 WHERE id=$1', [from.snapshot_id, to.id]);
  await q('UPDATE acquaintances SET snapshot_id=COALESCE(snapshot_id, $2) WHERE id=$1', [to.id, from.snapshot_id]);
  await q("UPDATE acquaintances SET status='dismissed', merged_into=$2, snapshot_id=NULL, decided_by='Memora (greeting)', decided_at=now() WHERE id=$1", [from.id, to.id]);
  const m = (await q('INSERT INTO person_merges (patient_id, from_id, to_id, from_name, to_name, evidence, snapshot_id, entry_ids) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [patientId, from.id, to.id, from.name, to.name, String(phrase).slice(0, 200), from.snapshot_id, entries])).rows[0];
  return { merge_id: m.id, to: { id: to.id, name: to.name }, from: { id: from.id, name: from.name } };
}

export async function undoMerge(patientId, mergeId) {
  const m = (await q("SELECT * FROM person_merges WHERE id=$1 AND patient_id=$2 AND status='active'", [mergeId, patientId])).rows[0];
  if (!m) return false;
  await q("UPDATE acquaintances SET status='noticed', merged_into=NULL, snapshot_id=$2, decided_by=NULL, decided_at=NULL WHERE id=$1", [m.from_id, m.snapshot_id]);
  await q('UPDATE face_snapshots SET acquaintance_id=$2 WHERE id=$1', [m.snapshot_id, m.from_id]);
  await q('UPDATE acquaintances SET snapshot_id=NULL WHERE id=$1 AND snapshot_id=$2', [m.to_id, m.snapshot_id]);
  if (m.entry_ids?.length) await q("UPDATE entries SET text = replace(text, $2, $3) WHERE id = ANY($1::bigint[])", [m.entry_ids, `Talking with ${m.to_name}:`, `Talking with ${m.from_name}:`]);
  await q("UPDATE person_merges SET status='undone' WHERE id=$1", [m.id]);
  return true;
}

// A face seen earlier may belong to a card that was since joined to someone: follow that to who it is now.
export async function resolvePerson(patientId, id) {
  let cur = Number(id);
  for (let i = 0; i < 4; i++) {
    const r = (await q('SELECT id, merged_into FROM acquaintances WHERE id=$1 AND patient_id=$2', [cur, patientId])).rows[0];
    if (!r) return null; if (!r.merged_into) return cur; cur = Number(r.merged_into);
  }
  return cur;
}
