// The self-building knowledge store (kg_nodes, kg_edges): a structured picture of one patient, derived from everything else.
//   people and how they are related   <- the people records (the family web logic places them)
//   places, medicines, likes          <- the patient file
//   learned memories and who they are about <- the memory engine (never the patient file's own statements, never Tier 0)
// It is never edited by hand. ensureKnowledge() looks at a fingerprint of the sources and rebuilds only when they changed,
// so it stays current as people, places, the diary and memories are added, with no step for anyone to remember.
import crypto from 'node:crypto';
import { q } from './db.js';
import { buildFamily } from '../shared/family.js';
import { layerOf } from './memory/layers.js';
import { withFacts } from './people.js';
import { syncAcquaintances } from './acquaintances.js';

const locks = new Map(); // one rebuild at a time per patient
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

async function sources(id) {
  const patient = (await q('SELECT id, name FROM patients WHERE id=$1', [id])).rows[0];
  if (!patient) return null;
  const contacts = (await q('SELECT id, name, relationship, designation, circle, mention FROM contacts WHERE patient_id=$1 ORDER BY id', [id])).rows;
  const places = (await q('SELECT id, label FROM places WHERE patient_id=$1 ORDER BY id', [id])).rows;
  const meds = (await q('SELECT id, name, dose, schedule FROM medicines WHERE patient_id=$1 ORDER BY id', [id])).rows;
  const prof = (await q('SELECT likes, calming, updated_at FROM patient_profiles WHERE patient_id=$1', [id])).rows[0] || {};
  const mems = (await q(`SELECT m.id, m.kind, m.text, m.tier, m.subject_type, m.subject_id, m.confidence,
                                (SELECT COALESCE(json_agg(s.source_table), '[]') FROM memory_sources s WHERE s.memory_id=m.id) AS src
                           FROM memories m WHERE m.patient_id=$1 AND m.status='active' AND m.tier >= 1 ORDER BY m.id DESC LIMIT 300`, [id])).rows;
  const photos = (await q('SELECT contact_id, MAX(id) AS id FROM photos WHERE patient_id=$1 GROUP BY contact_id', [id])).rows;
  // the people web: individuals noticed in what was written, what ties them to memories, and to each other
  const acq = (await q("SELECT id, name, relation_hint, status, mentions, days, contact_id FROM acquaintances WHERE patient_id=$1 AND status <> 'dismissed' ORDER BY id", [id])).rows;
  const acqMem = (await q("SELECT m.acquaintance_id, m.source_id FROM acquaintance_mentions m JOIN acquaintances a ON a.id=m.acquaintance_id WHERE a.patient_id=$1 AND m.source_table='memories' ORDER BY 1, 2", [id])).rows;
  const acqLinks = (await q('SELECT a_id, b_id, type FROM acquaintance_links WHERE patient_id=$1 ORDER BY 1, 2', [id])).rows;
  return { patient, contacts, places, meds, prof, mems, photos, acq, acqMem, acqLinks };
}

const fingerprintOf = (s) => crypto.createHash('md5').update(JSON.stringify([
  s.patient.name, s.contacts, s.places, s.meds, s.prof.likes, s.prof.calming, s.mems.map((m) => [m.id, m.text, m.tier, m.subject_id]), s.photos.map((p) => [p.contact_id, p.id]), s.acq, s.acqMem, s.acqLinks,
])).digest('hex');

async function rebuild(id, s, fingerprint) {
  const fam0 = buildFamily({ patient: { ...s.patient, photo_id: s.photos.find((p) => p.contact_id == null)?.id ?? null }, contacts: s.contacts.map((c) => ({ ...c, photo_id: s.photos.find((p) => p.contact_id === c.id)?.id ?? null })), places: [], likes: [], calming: [], memories: [], entries: [] });
  const fam = { ...fam0, people: withFacts(fam0.people, s.contacts) };
  const nodes = []; const edges = []; const keys = new Set();
  const node = (key, kind, label, attrs, source) => { if (!keys.has(key)) { keys.add(key); nodes.push({ key, kind, label: clip(label, 120), attrs, source }); } };
  const edge = (a, b, type, provenance) => { if (keys.has(a) && keys.has(b)) edges.push({ a, b, type, provenance }); };

  const keyOf = new Map(); // family web id -> store key
  for (const p of fam.people) {
    const key = p.contactId != null ? `person:${p.contactId}` : 'patient';
    keyOf.set(p.id, key);
    if (key === 'patient') node(key, 'patient', p.label, {}, 'patients');
    else node(key, 'person', p.label, { relation: p.relation, designation: p.designation || null, circle: p.circle || null, generation: p.gen, passed: Boolean(p.passed), facts: p.facts, contact_id: p.contactId, photo: Boolean(p.photoId) }, 'contacts');
  }
  for (const e of fam.edges) edge(keyOf.get(e.source), keyOf.get(e.target), e.type, 'the words of the relationship');
  for (const p of s.places) { node(`place:${p.id}`, 'place', p.label, {}, 'places'); edge('patient', `place:${p.id}`, 'knows', 'the places list'); }
  for (const m of s.meds) { node(`medicine:${m.id}`, 'medicine', m.name, { dose: m.dose, schedule: m.schedule }, 'medicines'); edge('patient', `medicine:${m.id}`, 'takes', 'the medicines list'); }
  for (const [list, type] of [[s.prof.likes, 'likes'], [s.prof.calming, 'calming']]) for (const t of list || []) { const k = `theme:${type}:${String(t).toLowerCase()}`; node(k, 'theme', t, { type }, 'profile'); edge('patient', k, type === 'likes' ? 'likes' : 'settled by', 'the patient file'); }
  // learned memories only: what the patient file itself says is already above as people, places and themes
  for (const m of s.mems) {
    if (layerOf((m.src || []).map((t) => ({ table: t }))) === 'file') continue;
    const k = `memory:${m.id}`; node(k, 'memory', m.text, { tier: m.tier, kind: m.kind, confidence: Number(m.confidence) }, 'memories');
    if (m.subject_type === 'contact' && m.subject_id) edge(k, `person:${m.subject_id}`, 'about', 'the memory is about this person');
    else edge(k, 'patient', 'about', 'the memory is about the patient');
  }
  // people met day to day: each is one individual, with the memories about them and the people they are tied to
  for (const a of s.acq) { node(`acq:${a.id}`, 'acquaintance', a.name, { relation: a.relation_hint, status: a.status, mentions: a.mentions, days: a.days, in_family_web: a.contact_id != null }, 'acquaintances'); edge('patient', `acq:${a.id}`, 'met', 'named in what was written'); }
  for (const m of s.acqMem) edge(`memory:${m.source_id}`, `acq:${m.acquaintance_id}`, 'about', 'the memory names this person');
  for (const l of s.acqLinks) edge(`acq:${l.a_id}`, `acq:${l.b_id}`, l.type, 'named together');

  await q('DELETE FROM kg_edges WHERE patient_id=$1', [id]);
  await q('DELETE FROM kg_nodes WHERE patient_id=$1', [id]);
  for (const n of nodes) await q('INSERT INTO kg_nodes (patient_id, key, kind, label, attrs, source) VALUES ($1,$2,$3,$4,$5,$6)', [id, n.key, n.kind, n.label, JSON.stringify(n.attrs), n.source]);
  for (const e of edges) await q('INSERT INTO kg_edges (patient_id, source_key, target_key, type, provenance) VALUES ($1,$2,$3,$4,$5)', [id, e.a, e.b, e.type, e.provenance]);
  await q(`INSERT INTO kg_state (patient_id, fingerprint, built_at, nodes, edges) VALUES ($1,$2, now(), $3, $4)
           ON CONFLICT (patient_id) DO UPDATE SET fingerprint=EXCLUDED.fingerprint, built_at=now(), nodes=EXCLUDED.nodes, edges=EXCLUDED.edges, builds=kg_state.builds+1`, [id, fingerprint, nodes.length, edges.length]);
  return { nodes: nodes.length, edges: edges.length };
}

// Bring the store up to date if (and only if) its sources have changed. Returns { rebuilt, nodes, edges }.
export function ensureKnowledge(id) {
  const run = (locks.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
    const s = await sources(id);
    if (!s) return { rebuilt: false, nodes: 0, edges: 0 };
    const fp = fingerprintOf(s);
    const st = (await q('SELECT fingerprint, nodes, edges FROM kg_state WHERE patient_id=$1', [id])).rows[0];
    if (st && st.fingerprint === fp) return { rebuilt: false, nodes: st.nodes, edges: st.edges };
    return { rebuilt: true, ...(await rebuild(id, s, fp)) };
  });
  locks.set(id, run);
  return run;
}

export async function readKnowledge(id) {
  const nodes = (await q('SELECT key, kind, label, attrs, source FROM kg_nodes WHERE patient_id=$1 ORDER BY id', [id])).rows;
  const edges = (await q('SELECT source_key AS source, target_key AS target, type, provenance FROM kg_edges WHERE patient_id=$1 ORDER BY id', [id])).rows;
  const state = (await q('SELECT built_at, nodes, edges, builds FROM kg_state WHERE patient_id=$1', [id])).rows[0] || null;
  const counts = {}; for (const n of nodes) counts[n.kind] = (counts[n.kind] || 0) + 1;
  return { nodes, edges, counts, state };
}

// Keeps every patient's store current in the background, so it is ready before anyone asks for it.
export async function sweepKnowledge() {
  for (const { id } of (await q('SELECT id FROM patients ORDER BY id')).rows) { try { await syncAcquaintances(id); await ensureKnowledge(id); } catch { /* one patient failing must not stop the rest */ } }
}
