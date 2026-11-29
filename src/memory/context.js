// Memora Core, milestone 2: the context an assistant is given. Not just "what matches" but what matches AND is trusted,
// current and has proved useful. The ranking adapts to the people around the patient:
//   score = match x trust x recency x use x feedback
//   match     how well the memory fits the question (keyword rank today; meaning-based search is milestone 3)
//   trust     the memory's confidence: higher when a person confirmed it or it was mentioned again
//   recency   events and observations fade with age; facts, preferences and routines do not
//   use       memories that keep being used in answers rise slightly
//   feedback  "helpful" and "confirmed" lift a memory, "unhelpful" lowers it; "wrong" removes it
import { q } from '../db.js';
import { search } from './retrieve.js';

const HALF_LIFE_DAYS = { event: 30, observation: 45 };
const ESSENTIAL = ['language', 'communication', 'calming', 'trigger', 'likes'];
const DAY = 864e5;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export async function feedbackCounts(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const ph = ids.map((_, i) => `$${i + 1}`).join(',');
  for (const r of (await q(`SELECT memory_id, signal, COUNT(*)::int AS n FROM memory_feedback WHERE memory_id IN (${ph}) GROUP BY memory_id, signal`, ids)).rows) {
    const k = String(r.memory_id); out.set(k, { ...(out.get(k) || {}), [r.signal]: r.n });
  }
  return out;
}

// One memory's score and the reasons for it, in plain words.
export function adaptiveScore(row, { maxRank, words, now, fb = {} }) {
  const why = [];
  const text = String(row.text).toLowerCase();
  const hit = words.filter((w) => text.includes(w));
  const match = words.length ? (maxRank > 0 ? clamp(row.score / maxRank, 0.15, 1) : 0.5) : 0.5;
  if (hit.length) why.push(`matches ${hit.slice(0, 4).join(', ')}`);

  const trust = Number(row.confidence);
  if ((fb.confirmed || 0) > 0) why.push('confirmed by a person');
  else if (trust >= 0.95) why.push('well supported');
  else if (trust < 0.6) why.push('low trust');

  const age = Math.max(0, (now - new Date(row.valid_from).getTime()) / DAY);
  const hl = HALF_LIFE_DAYS[row.kind];
  const recency = hl ? Math.max(0.25, 0.5 ** (age / hl)) : 1;
  if (hl) why.push(age < 2 ? 'from today' : `${Math.round(age)} days old, fades with age`);

  const used = Number(row.use_count || 0);
  const use = 1 + 0.05 * Math.min(used, 6);
  if (used) why.push(`used ${used} time${used === 1 ? '' : 's'}`);

  const up = (fb.helpful || 0) + 2 * (fb.confirmed || 0); const down = fb.unhelpful || 0;
  const feedback = clamp(1 + 0.15 * up - 0.3 * down, 0.3, 1.6);
  if (down) why.push(`marked unhelpful ${down} time${down === 1 ? '' : 's'}`);
  if ((fb.helpful || 0) > 0) why.push(`marked helpful ${fb.helpful} time${fb.helpful === 1 ? '' : 's'}`);

  return { score: Math.round(match * trust * recency * use * feedback * 10000) / 10000, why };
}

// The memories to hand an assistant for this question. `forModel` leaves out Tier 0 (never sent to a model).
export async function context(patientId, { query = '', now = new Date(), limit = 8, forModel = true, budgetChars = 1800, essentials = 4 } = {}) {
  const at = new Date(now).getTime();
  const words = [...new Set(String(query).toLowerCase().match(/[a-z]{3,}/g) || [])];
  const rows = words.length ? await search(patientId, { query, limit: 40, forModel }) : [];
  const fb = await feedbackCounts(rows.map((r) => r.id));
  const maxRank = Math.max(0, ...rows.map((r) => Number(r.score)));

  const ranked = rows.map((r) => ({ r, ...adaptiveScore(r, { maxRank, words, now: at, fb: fb.get(String(r.id)) || {} }) })).sort((a, b) => b.score - a.score || b.r.confidence - a.r.confidence);
  const memories = []; let used = 0; let dropped = 0;
  for (const x of ranked) {
    if (memories.length >= limit || (memories.length && used + x.r.text.length > budgetChars)) { dropped++; continue; }
    used += x.r.text.length;
    memories.push({ id: x.r.id, text: x.r.text, kind: x.r.kind, predicate: x.r.predicate, tier: x.r.tier, confidence: x.r.confidence, use_count: x.r.use_count, score: x.score, why: x.why, sources: x.r.sources, layer: x.r.layer });
  }

  // How to talk with them is always worth having, whatever was asked.
  const have = new Set(memories.map((m) => m.id));
  const base = (await search(patientId, { query: '', limit: 80, forModel })).filter((r) => ESSENTIAL.includes(r.predicate) && !have.has(r.id));
  const essential = base.sort((a, b) => b.confidence - a.confidence).slice(0, essentials)
    .map((r) => ({ id: r.id, text: r.text, kind: r.kind, predicate: r.predicate, tier: r.tier, confidence: r.confidence, score: null, why: ['always included'], sources: r.sources, layer: r.layer }));

  return { now: new Date(at).toISOString(), query, words, matched: rows.length, memories, essentials: essential, budgetChars, dropped };
}

// Today's medicines and what has been logged so far, for questions like "did I take my tablet?". Answered only from the log.
export async function todaySummary(patientId, now = new Date()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const medicines = (await q('SELECT name, dose, schedule FROM medicines WHERE patient_id=$1 ORDER BY name', [patientId])).rows;
  const logs = (await q("SELECT ts, text FROM care_logs WHERE patient_id=$1 AND kind='medicine' AND ts::date = $2::date ORDER BY ts", [patientId, day])).rows;
  return { medicines, medicine_logs: logs };
}
