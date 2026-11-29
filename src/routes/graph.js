import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient } from '../auth.js';

const r = Router(); // patient scope is checked by guardPatient on /patients/:id

const LIMITS = { memories: 300, entries: 120, logs: 120, observations: 100 };
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const day = (ts) => new Date(ts).toISOString().slice(0, 10);

// Everything Memora holds about one patient as a graph: notes (nodes) and the links between them, like a vault.
// Team only: it carries the full words of every record, Tier 0 included, and marks each node's tier.
r.get('/patients/:id/graph', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const nodes = []; const ids = new Set(); const edges = [];
  const node = (n) => { nodes.push(n); ids.add(n.id); return n; };
  const link = (source, target, type) => edges.push({ source, target, type });
  const truncated = {};

  const patient = (await q('SELECT id, name, patient_code FROM patients WHERE id=$1', [id])).rows[0];
  if (!patient) return res.status(404).json({ error: 'not_found' });
  const me = node({ id: `patient:${id}`, type: 'patient', label: patient.name, text: `Patient ${patient.patient_code}`, meta: {} });

  const prof = (await q('SELECT updated_at FROM patient_profiles WHERE patient_id=$1', [id])).rows[0];
  if (prof) { node({ id: `file:${id}`, type: 'file', label: 'Patient file', text: 'The profile filled in during onboarding', ts: prof.updated_at }); link(me.id, `file:${id}`, 'has'); }

  for (const c of (await q('SELECT id, name, relationship, mention FROM contacts WHERE patient_id=$1 ORDER BY name', [id])).rows) {
    node({ id: `contact:${c.id}`, type: 'contact', label: c.name, text: [c.relationship, c.mention && `Mention: ${c.mention}`].filter(Boolean).join('. ') || 'A person in their life' });
    link(me.id, `contact:${c.id}`, 'knows');
  }
  for (const p of (await q('SELECT id, label FROM places WHERE patient_id=$1 ORDER BY label', [id])).rows) {
    node({ id: `place:${p.id}`, type: 'place', label: p.label, text: 'A place that matters' }); link(me.id, `place:${p.id}`, 'goes to');
  }
  for (const m of (await q('SELECT id, name, dose, schedule FROM medicines WHERE patient_id=$1 ORDER BY name', [id])).rows) {
    node({ id: `medicine:${m.id}`, type: 'medicine', label: m.name, text: [m.dose, m.schedule].filter(Boolean).join(' · ') || 'A medicine' }); link(me.id, `medicine:${m.id}`, 'takes');
  }

  const pf = (await q("SELECT id, version, approved_at, content FROM patient_portfolios WHERE patient_id=$1 AND status='approved' ORDER BY version DESC LIMIT 1", [id])).rows[0];
  if (pf) { node({ id: `portfolio:${pf.id}`, type: 'file', label: `Portfolio v${pf.version}`, text: pf.content?.headline || 'The approved portfolio', ts: pf.approved_at }); link(me.id, `portfolio:${pf.id}`, 'has'); }

  const watch = (await q('SELECT COUNT(*)::int AS n, MAX(day) AS last FROM daily_metrics WHERE patient_id=$1', [id])).rows[0];
  if (watch.n) { node({ id: `watch:${id}`, type: 'file', label: 'Watch data', text: `${watch.n} days of sleep, steps and heart rate` }); link(me.id, `watch:${id}`, 'has'); }

  // Diary, care logs and log arena notes hang off one folder node each, so they read as groups.
  const folder = (key, label, n) => { if (n) { node({ id: `folder:${key}`, type: 'folder', label, text: `${n} shown` }); link(me.id, `folder:${key}`, 'has'); } };

  const entries = (await q('SELECT id, ts, text, source, tier FROM entries WHERE patient_id=$1 ORDER BY ts DESC LIMIT $2', [id, LIMITS.entries + 1])).rows;
  truncated.entries = entries.length > LIMITS.entries; entries.length = Math.min(entries.length, LIMITS.entries);
  folder('diary', 'Diary', entries.length);
  for (const e of entries) { node({ id: `entry:${e.id}`, type: 'entry', label: `${day(e.ts)} ${clip(e.text, 28)}`, text: e.text, tier: e.tier, ts: e.ts, meta: { source: e.source } }); link(`folder:diary`, `entry:${e.id}`, 'has'); }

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

  // Memories (active, and candidates waiting for review) with where each came from.
  const mems = (await q(
    `SELECT id, kind, predicate, subject_type, subject_id, text, tier, confidence, status, valid_from, created_by, speaker, review_note, supersedes_id, use_count
       FROM memories WHERE patient_id=$1 AND status IN ('active','candidate') ORDER BY (status='candidate') DESC, created_at DESC LIMIT $2`, [id, LIMITS.memories + 1])).rows;
  truncated.memories = mems.length > LIMITS.memories; mems.length = Math.min(mems.length, LIMITS.memories);
  for (const m of mems) {
    node({ id: `memory:${m.id}`, type: 'memory', label: clip(m.text, 44), text: m.text, tier: m.tier, status: m.status, ts: m.valid_from,
      meta: { kind: m.kind, predicate: m.predicate, confidence: Number(m.confidence), speaker: m.speaker, by: m.created_by, used: m.use_count, note: m.review_note ? m.review_note.replace(/conflicts with #\d+/, 'conflicts with another memory') : null } });
  }
  if (mems.length) {
    const ph = mems.map((_, i) => `$${i + 1}`).join(',');
    const srcs = (await q(`SELECT memory_id, source_table, source_id FROM memory_sources WHERE memory_id IN (${ph})`, mems.map((m) => m.id))).rows;
    const bySrc = new Map();
    for (const s of srcs) (bySrc.get(String(s.memory_id)) || bySrc.set(String(s.memory_id), []).get(String(s.memory_id))).push(s);
    const sourceNode = (s) => ({ entries: `entry:${s.source_id}`, care_logs: `log:${s.source_id}`, observations: `obs:${s.source_id}`, profile: `file:${id}` })[s.source_table] || null;
    for (const m of mems) {
      const from = (bySrc.get(String(m.id)) || []).map(sourceNode).filter((x) => x && ids.has(x));
      for (const f of [...new Set(from)]) link(`memory:${m.id}`, f, 'from');
      const subj = m.subject_id && ids.has(`${m.subject_type}:${m.subject_id}`) ? `${m.subject_type}:${m.subject_id}` : null;
      if (subj) link(`memory:${m.id}`, subj, 'about');
      else if (!from.length) link(`memory:${m.id}`, me.id, 'about'); // nothing more specific to hang it on
      if (m.supersedes_id && ids.has(`memory:${m.supersedes_id}`)) link(`memory:${m.id}`, `memory:${m.supersedes_id}`, 'replaces');
      const c = /conflicts with #(\d+)/.exec(m.review_note || '');
      if (c && ids.has(`memory:${c[1]}`)) link(`memory:${m.id}`, `memory:${c[1]}`, 'conflicts');
    }
  }

  const keep = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const counts = {}; for (const n of nodes) counts[n.type] = (counts[n.type] || 0) + 1;
  res.json({ nodes, edges: keep, counts, truncated, review: mems.filter((m) => m.status === 'candidate').length });
}));

export default r;
