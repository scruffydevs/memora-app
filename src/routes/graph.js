import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient } from '../auth.js';
import { layerOf, FILE_FIELDS } from '../memory/layers.js';
import { syncAcquaintances, readAcquaintances } from '../acquaintances.js';

const r = Router(); // patient scope is checked by guardPatient on /patients/:id

const LIMITS = { memories: 300, entries: 120, logs: 120, observations: 100 };
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const day = (ts) => new Date(ts).toISOString().slice(0, 10);
// How a statement derived from the patient file reads when it is shown as data rather than as a memory.
const TAG_PREFIX = { trait: 'Described as ', likes: 'Likes ', dislikes: 'Dislikes ', calming: 'What helps calm them: ', trigger: 'Tends to be upset by: ' };
const VALUE_AS_IS = new Set(['preferred_name', 'age_band']);
const valueOf = (predicate, text) => {
  const pre = TAG_PREFIX[predicate]; if (pre && text.startsWith(pre)) return text.slice(pre.length);
  if (!VALUE_AS_IS.has(predicate) && !FILE_FIELDS[predicate]?.many && text.includes(': ')) return text.slice(text.indexOf(': ') + 2);
  return text;
};

// Everything Memora holds about one patient as a graph of linked notes, like a vault, in two layers:
//   Patient file (raw data): what was recorded. It hangs under the Patient file note: the file's own entries (identity, history, health,
//     preferences), people, places, medicines, diary, care logs, log arena notes, watch data, the portfolio.
//   Memories: what Memora learned from that data or from what people said. They link to what they are about and where they came from.
// For the team and for the patient it is about (guardPatient keeps a patient to their own record): it carries the full words of
// every record, Tier 0 included, and marks each node's tier.
r.get('/patients/:id/graph', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const nodes = []; const ids = new Set(); const edges = [];
  const node = (n) => { nodes.push({ layer: 'record', ...n }); ids.add(n.id); return n; };
  const link = (source, target, type) => edges.push({ source, target, type });
  const truncated = {};

  const patient = (await q('SELECT id, name, patient_code FROM patients WHERE id=$1', [id])).rows[0];
  if (!patient) return res.status(404).json({ error: 'not_found' });
  const me = node({ id: `patient:${id}`, type: 'patient', layer: 'hub', label: patient.name, text: `Patient ${patient.patient_code}`, meta: {} });
  const prof = (await q('SELECT updated_at FROM patient_profiles WHERE patient_id=$1', [id])).rows[0];
  const file = node({ id: `file:${id}`, type: 'file', label: 'Patient file', text: 'Everything recorded about them: history, health, preferences, people, medicines, places and logs.', ts: prof?.updated_at ?? null });
  link(me.id, file.id, 'has');

  for (const c of (await q('SELECT id, name, relationship, designation, circle, mention FROM contacts WHERE patient_id=$1 ORDER BY name', [id])).rows) {
    node({ id: `contact:${c.id}`, type: 'contact', label: c.name, text: [c.relationship, c.designation, c.circle === 'close' && 'Close family', c.circle === 'carer' && 'Assigned carer', c.mention && `Mention: ${c.mention}`].filter(Boolean).join('. ') || 'A person in their life' });
    link(file.id, `contact:${c.id}`, 'holds');
  }
  for (const p of (await q('SELECT id, label FROM places WHERE patient_id=$1 ORDER BY label', [id])).rows) {
    node({ id: `place:${p.id}`, type: 'place', label: p.label, text: 'A place that matters' }); link(file.id, `place:${p.id}`, 'holds');
  }
  for (const m of (await q('SELECT id, name, dose, schedule FROM medicines WHERE patient_id=$1 ORDER BY name', [id])).rows) {
    node({ id: `medicine:${m.id}`, type: 'medicine', label: m.name, text: [m.dose, m.schedule].filter(Boolean).join(' · ') || 'A medicine' }); link(file.id, `medicine:${m.id}`, 'holds');
  }
  const pf = (await q("SELECT id, version, approved_at, content FROM patient_portfolios WHERE patient_id=$1 AND status='approved' ORDER BY version DESC LIMIT 1", [id])).rows[0];
  if (pf) { node({ id: `portfolio:${pf.id}`, type: 'doc', label: `Portfolio v${pf.version}`, text: pf.content?.headline || 'The approved portfolio', ts: pf.approved_at }); link(file.id, `portfolio:${pf.id}`, 'holds'); }
  const watch = (await q('SELECT COUNT(*)::int AS n FROM daily_metrics WHERE patient_id=$1', [id])).rows[0];
  if (watch.n) { node({ id: `watch:${id}`, type: 'doc', label: 'Watch data', text: `${watch.n} days of sleep, steps and heart rate` }); link(file.id, `watch:${id}`, 'holds'); }

  // Diary, care logs and log arena notes hang off one folder node each, so they read as groups.
  const folder = (key, label, n) => { if (n) { node({ id: `folder:${key}`, type: 'folder', label, text: `${n} shown` }); link(file.id, `folder:${key}`, 'holds'); } };

  const entries = (await q('SELECT id, ts, text, source, tier FROM entries WHERE patient_id=$1 ORDER BY ts DESC LIMIT $2', [id, LIMITS.entries + 1])).rows;
  truncated.entries = entries.length > LIMITS.entries; entries.length = Math.min(entries.length, LIMITS.entries);
  folder('diary', 'Diary', entries.length);
  for (const e of entries) { node({ id: `entry:${e.id}`, type: 'entry', label: `${day(e.ts)} ${clip(e.text, 28)}`, text: e.text, tier: e.tier, ts: e.ts, meta: { source: e.source } }); link('folder:diary', `entry:${e.id}`, 'has'); }

  const logs = (await q('SELECT id, ts, kind, text, severity FROM care_logs WHERE patient_id=$1 ORDER BY ts DESC LIMIT $2', [id, LIMITS.logs + 1])).rows;
  truncated.logs = logs.length > LIMITS.logs; logs.length = Math.min(logs.length, LIMITS.logs);
  folder('logs', 'Care logs', logs.length);
  for (const l of logs) { node({ id: `log:${l.id}`, type: 'log', label: `${day(l.ts)} ${l.kind}`, text: l.text, tier: 1, ts: l.ts, meta: { kind: l.kind, severity: l.severity } }); link('folder:logs', `log:${l.id}`, 'has'); }

  const obs = (await q('SELECT id, ts, context_type, context_relation, medicine_id, note FROM observations WHERE patient_id=$1 ORDER BY ts DESC LIMIT $2', [id, LIMITS.observations + 1])).rows;
  truncated.observations = obs.length > LIMITS.observations; obs.length = Math.min(obs.length, LIMITS.observations);
  folder('observations', 'Log arena', obs.length);
  for (const o of obs) {
    node({ id: `obs:${o.id}`, type: 'observation', label: `${day(o.ts)} ${o.context_type === 'none' ? 'note' : `${o.context_relation} ${o.context_type}`}`, text: o.note || 'A note on how they were', tier: 1, ts: o.ts });
    link('folder:observations', `obs:${o.id}`, 'has');
    if (o.medicine_id) link(`obs:${o.id}`, `medicine:${o.medicine_id}`, 'about');
  }
  if (entries.length) {
    const ph = entries.map((_, i) => `$${i + 1}`).join(',');
    for (const x of (await q(`SELECT entry_id, contact_id FROM entry_contacts WHERE entry_id IN (${ph})`, entries.map((e) => e.id))).rows) link(`entry:${x.entry_id}`, `contact:${x.contact_id}`, 'mentions');
  }

  // The engine's statements, split into the two layers by where each came from.
  const mems = (await q(
    `SELECT id, kind, predicate, subject_type, subject_id, text, tier, confidence, status, valid_from, created_by, speaker, review_note, supersedes_id, use_count
       FROM memories WHERE patient_id=$1 AND status IN ('active','candidate') ORDER BY (status='candidate') DESC, created_at DESC LIMIT $2`, [id, LIMITS.memories + 1])).rows;
  truncated.memories = mems.length > LIMITS.memories; mems.length = Math.min(mems.length, LIMITS.memories);
  const bySrc = new Map();
  if (mems.length) {
    const ph = mems.map((_, i) => `$${i + 1}`).join(',');
    for (const s of (await q(`SELECT memory_id, source_table, source_id FROM memory_sources WHERE memory_id IN (${ph})`, mems.map((m) => m.id))).rows) {
      const k = String(s.memory_id); (bySrc.get(k) || bySrc.set(k, []).get(k)).push(s);
    }
  }
  const learned = []; const fileData = new Map(); // predicate -> statements that are really patient file entries
  for (const m of mems) {
    const src = bySrc.get(String(m.id)) || [];
    if (m.status === 'active' && layerOf(src.map((s) => ({ table: s.source_table }))) === 'file') (fileData.get(m.predicate) || fileData.set(m.predicate, []).get(m.predicate)).push(m);
    else learned.push(m);
  }
  for (const [predicate, list] of fileData) {
    const def = FILE_FIELDS[predicate] || { label: predicate.replace(/_/g, ' '), section: 'Other' };
    const values = list.map((m) => valueOf(predicate, m.text));
    node({ id: `field:${predicate}`, type: 'field', label: def.label, text: values.join('\n'), tier: Math.min(...list.map((m) => m.tier)), ts: file.ts,
      meta: { section: def.section, many: Boolean(def.many), items: values.length } });
    link(file.id, `field:${predicate}`, 'holds');
  }

  for (const m of learned) {
    node({ id: `memory:${m.id}`, type: 'memory', layer: 'memory', label: clip(m.text, 44), text: m.text, tier: m.tier, status: m.status, ts: m.valid_from,
      meta: { kind: m.kind, predicate: m.predicate, confidence: Number(m.confidence), speaker: m.speaker, by: m.created_by, used: m.use_count, note: m.review_note ? m.review_note.replace(/conflicts with #\d+/, 'conflicts with another memory') : null } });
  }
  const sourceNode = (s) => ({ entries: `entry:${s.source_id}`, care_logs: `log:${s.source_id}`, observations: `obs:${s.source_id}`, profile: `file:${id}` })[s.source_table] || null;
  for (const m of learned) {
    const from = (bySrc.get(String(m.id)) || []).map(sourceNode).filter((x) => x && ids.has(x));
    for (const f of [...new Set(from)]) link(`memory:${m.id}`, f, 'from');
    const subj = m.subject_id && ids.has(`${m.subject_type}:${m.subject_id}`) ? `${m.subject_type}:${m.subject_id}` : null;
    if (subj) link(`memory:${m.id}`, subj, 'about');
    else if (!from.length) link(`memory:${m.id}`, me.id, 'about'); // nothing more specific to hang it on
    if (m.supersedes_id && ids.has(`memory:${m.supersedes_id}`)) link(`memory:${m.id}`, `memory:${m.supersedes_id}`, 'replaces');
    const c = /conflicts with #(\d+)/.exec(m.review_note || '');
    if (c && ids.has(`memory:${c[1]}`)) link(`memory:${m.id}`, `memory:${c[1]}`, 'conflicts');
  }

  // People met day to day: each is one individual in the vault. Everything said or captured about them hangs under them, so a diary
  // line that names Shakti and a memory learned from it both lead to the same note.
  await syncAcquaintances(id);
  const web = await readAcquaintances(id);
  const acqMention = (await q("SELECT m.acquaintance_id, m.source_table, m.source_id FROM acquaintance_mentions m JOIN acquaintances a ON a.id=m.acquaintance_id WHERE a.patient_id=$1 AND a.status <> 'dismissed'", [id])).rows;
  for (const p of web.people) {
    node({ id: `acq:${p.id}`, type: 'acquaintance', layer: 'memory', label: p.name, status: p.status === 'noticed' ? 'candidate' : undefined, ts: p.last_seen,
      text: [p.relation_hint && `${p.relation_hint[0].toUpperCase()}${p.relation_hint.slice(1)}`, `Named in ${p.mentions} place${p.mentions === 1 ? '' : 's'} on ${p.days} day${p.days === 1 ? '' : 's'}`, p.contact_id ? 'In the family web (People)' : p.status === 'noticed' ? 'Noticed automatically, waiting for a person to check' : 'Confirmed by a person'].filter(Boolean).join('. '),
      meta: { relation: p.relation_hint, mentions: p.mentions, days: p.days, by: p.decided_by } });
    link(me.id, `acq:${p.id}`, 'met');
    if (p.contact_id) link(`acq:${p.id}`, `contact:${p.contact_id}`, 'same as');
  }
  for (const m of acqMention) link(`${m.source_table === 'entries' ? 'entry' : 'memory'}:${m.source_id}`, `acq:${m.acquaintance_id}`, m.source_table === 'entries' ? 'mentions' : 'about');
  for (const l of web.links) link(`acq:${l.a_id}`, `acq:${l.b_id}`, l.type);

  const keep = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const counts = {}; const layers = { record: 0, memory: 0 };
  for (const n of nodes) { counts[n.type] = (counts[n.type] || 0) + 1; if (n.layer === 'record') layers.record++; if (n.layer === 'memory') layers.memory++; }
  res.json({ nodes, edges: keep, counts, layers, truncated, review: learned.filter((m) => m.status === 'candidate').length });
}));

export default r;
