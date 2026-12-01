// Recall practice: when the patient is trying to remember someone, Memora does not rush in with the answer.
// Trying to remember is good for them, so Memora encourages first and waits. The team sets the rules, so the application never
// decides this alone: how long to wait (recall_settings.wait_seconds), how many nudges at most, how many sessions a day.
//   - a nudge comes only after the waiting time has passed with no answer, or when the patient asks for help themselves
//   - nudges get a little stronger, never all at once: 1 the kind of person, 2 a detail, 3 the first letter, 4 the name
//   - the name is given only if the team allowed all four levels; saying the name themselves ends it with praise
//   - the caregiver sees how each practice went (a care log note), so progress can be followed
import { q } from './db.js';
import { addCandidate } from './memory/store.js';
import { buildFamily } from '../shared/family.js';
import { withFacts } from './people.js';
import { parseRelation } from '../shared/family.js';

export const DEFAULTS = { enabled: true, wait_seconds: 12, max_levels: 3, daily_limit: 6 };
const STALE_MS = 10 * 60 * 1000;
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Words that say little about who someone is: these are left out when matching a description.
const COMMON = new Set('the and for with from that this about tell her his she him they them their has have had any all can could would should our your you not who what when where which how does did was were are know knew name called lady man woman person remember forgot think here there just like really very'.split(' '));
const tokens = (t) => [...new Set((String(t || '').toLowerCase().match(/[a-z]{3,}/g) || []).filter((w) => !COMMON.has(w)).map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)))];
const firstName = (name) => String(name).split(/\s+/).find((p) => p.length > 2 && !/^(dr|mr|mrs|ms)\.?$/i.test(p)) || String(name);

// Is what they said an attempt to remember someone?
const ATTEMPT = /(what(?:'s| is| was) (?:her|his|their) name|who (?:is|was) (?:she|he|that|this)\b|who(?:'s| is) that|i know (?:her|him|them)\b|i (?:can'?t|cannot|can not) (?:remember|recall|think of)|tip of my tongue|trying to (?:remember|recall)|i forgot (?:her|his|their) name|what do (?:they|you) call (?:her|him)|her name is\b.*\?|his name is\b.*\?|what(?:'s| is) the name of)/i;
export const isRecallAttempt = (t) => ATTEMPT.test(String(t || ''));
// Asking for help is the patient's own choice, so it is answered at once.
const HELP = /\b(help me|give me a (?:hint|clue)|a hint|a clue|i give up|can you (?:help|tell)|tell me (?:who|her|his|the name)|remind me|i (?:can'?t|cannot) think)\b/i;
export const isHelpRequest = (t) => HELP.test(String(t || ''));

export async function getSettings(id) {
  const row = (await q('SELECT enabled, wait_seconds, max_levels, daily_limit, updated_by, updated_at FROM recall_settings WHERE patient_id=$1', [id])).rows[0];
  return { ...DEFAULTS, ...(row || {}), set: Boolean(row) };
}
export async function saveSettings(id, b, by) {
  const cur = await getSettings(id);
  const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const next = { enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled, wait_seconds: int(b.wait_seconds, 3, 120, cur.wait_seconds), max_levels: int(b.max_levels, 1, 4, cur.max_levels), daily_limit: int(b.daily_limit, 1, 30, cur.daily_limit) };
  await q(`INSERT INTO recall_settings (patient_id, enabled, wait_seconds, max_levels, daily_limit, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6, now())
           ON CONFLICT (patient_id) DO UPDATE SET enabled=EXCLUDED.enabled, wait_seconds=EXCLUDED.wait_seconds, max_levels=EXCLUDED.max_levels, daily_limit=EXCLUDED.daily_limit, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [id, next.enabled, next.wait_seconds, next.max_levels, next.daily_limit, by]);
  return getSettings(id);
}

// Who might they be trying to remember? What they describe ("the lady who brings coffee") is matched against the people in their life.
async function findTarget(id, heard) {
  const patient = (await q('SELECT id, name FROM patients WHERE id=$1', [id])).rows[0];
  const contacts = (await q('SELECT id, name, relationship, designation, circle, mention FROM contacts WHERE patient_id=$1 ORDER BY id', [id])).rows;
  if (!patient || !contacts.length) return null;
  const fam = buildFamily({ patient, contacts, places: [], likes: [], calming: [], memories: [], entries: [] });
  const people = withFacts(fam.people.filter((p) => p.contactId != null), contacts);
  // Who fits the description best? Count how many of the words they used appear in what is known about each person
  // (relationship, designation, the note). A tie means we cannot tell, so no one is guessed.
  const want = tokens(heard);
  const scored = people.map((p) => { const have = new Set(tokens([p.relation, p.designation, ...(p.facts || [])].join(' '))); return { p, hits: want.filter((w) => have.has(w)).length }; })
    .filter((x) => x.hits > 0).sort((x, y) => y.hits - x.hits);
  if (!scored.length || (scored[1] && scored[1].hits === scored[0].hits)) return null;
  const node = scored[0].p;
  const c = contacts.find((x) => x.id === node.contactId);
  if (parseRelation(c.relationship || '', contacts, c.id).passed) return null; // a person who has passed away is not a recall exercise
  return c;
}

// A recent moment the patient and this person shared, from what was written or learned: a diary line, a spoken note, a memory about them.
// It is turned into a kind, short sentence with the name taken out, and anything that could upset (a fall, a row, an illness) is left out.
const UPSET = /\b(fell|fall|upset|angry|shout|cried|crying|died|dead|passed away|argu|hospital|pain|scared|afraid|confus|wander|lost|hit|hurt|forgot|forgotten)\b/i;
export async function recentMoment(patientId, c) {
  const names = new RegExp(`\\b(${[c.name, firstName(c.name)].map(esc).join('|')})\\b`, 'i');
  const rows = [
    ...(await q('SELECT id, text, ts FROM entries WHERE patient_id=$1 ORDER BY ts DESC LIMIT 60', [patientId])).rows.map((r) => ({ ...r, kind: 'diary line' })),
    ...(await q("SELECT id, text, created_at AS ts FROM memories WHERE patient_id=$1 AND status='active' AND tier >= 1 AND predicate NOT IN ('background','routine','communication') ORDER BY id DESC LIMIT 60", [patientId])).rows.map((r) => ({ ...r, kind: 'memory' })),
  ].filter((r) => names.test(r.text)).sort((a, b) => new Date(b.ts) - new Date(a.ts));
  for (const r of rows) {
    const sentence = String(r.text).split(/(?<=[.!?])\s+/).find((s) => names.test(s));
    if (!sentence || UPSET.test(sentence) || sentence.length > 160) continue;
    const said = sentence.replace(new RegExp(names.source, 'gi'), 'this person').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/^(?:the patient|she|he)\s+/i, '');
    return { text: `Recently, ${said.charAt(0).toLowerCase()}${said.slice(1)}.`, source: { kind: r.kind, id: r.id } };
  }
  return null;
}

// The words of a nudge. Each says a little more; none says "you forgot". Level 2 uses a recent shared moment when there is one.
export function nudgeText(level, c, moment = null) {
  const first = firstName(c.name);
  const scrubName = (t) => String(t || '').replace(new RegExp(`\\b(${[c.name, first].map(esc).join('|')})\\b`, 'gi'), 'they');
  if (level <= 1) return c.circle === 'close' ? 'This is someone from your family. Take your time.' : c.circle === 'carer' ? 'This is someone who helps look after you. Take your time.' : 'This is someone you know well. Take your time.';
  if (level === 2) {
    const rel = c.relationship && c.relationship.length <= 24 && !/'s\b/.test(c.relationship) ? c.relationship.toLowerCase() : null;
    const fact = moment ? moment.text : clip(scrubName(c.mention), 90);
    return [rel ? `This is your ${rel}.` : 'You know them well.', fact ? `${fact}.`.replace(/\.\.$/, '.') : ''].filter(Boolean).join(' ');
  }
  if (level === 3) return `Their name starts with ${first[0].toUpperCase()}. Does that help?`;
  return `This is ${c.name}. You know ${first} well.`;
}

const openSession = async (id) => {
  const s = (await q('SELECT * FROM recall_sessions WHERE patient_id=$1 AND ended_at IS NULL ORDER BY id DESC LIMIT 1', [id])).rows[0];
  if (!s) return null;
  if (Date.now() - new Date(s.touched_at).getTime() > STALE_MS) { await finish(s, false, 'it was left'); return null; }
  return s;
};
const contactOf = async (s) => (s.target_contact_id ? (await q('SELECT id, name, relationship, designation, circle, mention FROM contacts WHERE id=$1', [s.target_contact_id])).rows[0] : null);

// How much longer or shorter than the team's waiting time this person gets, learned from how it has gone. Never below 3 seconds in total.
const personExtra = async (patientId, contactId) => (await q('SELECT extra_seconds FROM recall_person_wait WHERE patient_id=$1 AND contact_id=$2', [patientId, contactId])).rows[0]?.extra_seconds ?? 0;
export const waitFor = (set, extra) => Math.max(3, set.wait_seconds + extra);
async function adapt(patientId, contactId, recalled, level) {
  const step = recalled && level <= 1 ? 2 : (!recalled && level > 0) || level >= 3 ? -2 : 0; // quick: a little longer next time; a struggle: a little less
  if (!step) return;
  await q(`INSERT INTO recall_person_wait (patient_id, contact_id, extra_seconds, updated_at) VALUES ($1,$2,$3, now())
           ON CONFLICT (patient_id, contact_id) DO UPDATE SET extra_seconds = LEAST(12, GREATEST(-6, recall_person_wait.extra_seconds + $3)), updated_at=now()`, [patientId, contactId, step]);
}

// Close the attempt and tell the caregiver how it went, in plain words.
async function finish(s, recalled, how) {
  await q('UPDATE recall_sessions SET ended_at=now(), recalled=$2 WHERE id=$1', [s.id, recalled]);
  const c = await contactOf(s);
  if (!c) return;
  await adapt(s.patient_id, c.id, recalled, s.level);
  // What happened becomes a candidate memory a caregiver confirms, so the story of this person builds from real moments (never on its own)
  if (recalled || s.level > 0) {
    const text = recalled ? `Placed ${c.name} ${s.level ? 'after ' + s.level + ' gentle nudge' + (s.level === 1 ? '' : 's') : 'on their own'} when they came into view` : `Found it hard to place ${c.name} today; ${s.level} gentle nudge${s.level === 1 ? '' : 's'} given`;
    await addCandidate({ patientId: s.patient_id, kind: 'event', predicate: 'event', text, tier: 1, confidence: 0.6, createdBy: 'Recall practice', subjectType: 'contact', subjectId: c.id, sources: [{ table: 'manual', id: null, tier: 1, note: 'recall practice' }] }, { speaker: 'system', note: 'from a recall practice' }).catch(() => {});
  }
  const text = recalled
    ? `Recall practice: they remembered ${c.name} ${s.level ? `with ${s.level} nudge${s.level === 1 ? '' : 's'}` : 'on their own'}. Well done.`
    : `Recall practice: they were trying to remember ${c.name}; ${s.level} nudge${s.level === 1 ? '' : 's'} given, ${how}. A gentle chat about ${c.name} may help.`;
  await q("INSERT INTO care_logs (patient_id, kind, text, logged_by) VALUES ($1,'note',$2,'Voice diary')", [s.patient_id, text]);
}

// The next nudge, if the rules allow it. `asked` means the patient asked for help, so the waiting time does not apply.
export async function nudgeNow(id, { asked = false } = {}) {
  const set = await getSettings(id);
  if (!set.enabled) return { ok: false, error: 'off' };
  const s = await openSession(id);
  if (!s) return { ok: false, error: 'no_session' };
  const c = await contactOf(s);
  if (!c) return { ok: false, error: 'no_session' };
  const wait = waitFor(set, await personExtra(id, c.id));
  if (!asked) {
    const base = Math.max(...[s.started_at, s.touched_at, s.last_nudge_at].filter(Boolean).map((d) => new Date(d).getTime()));
    const left = Math.ceil((base + wait * 1000 - Date.now()) / 1000);
    if (left > 0) return { ok: false, error: 'too_soon', remaining: left };
  }
  if (s.level === 0) { // the first nudge of a session counts against the day's limit
    const used = (await q("SELECT COUNT(*)::int AS n FROM recall_sessions WHERE patient_id=$1 AND level > 0 AND started_at::date = now()::date", [id])).rows[0].n;
    if (used >= set.daily_limit) { await finish(s, false, 'the daily limit was reached'); return { ok: true, done: true, reply: 'Let us rest this one for now. Would you like to talk about something else?' }; }
  }
  const level = s.level + 1;
  const last = level >= set.max_levels;
  await q('UPDATE recall_sessions SET level=$2, last_nudge_at=now(), touched_at=now() WHERE id=$1', [s.id, level]);
  const moment = level === 2 ? await recentMoment(id, c) : null; // a recent shared moment from the diary or memories, when there is one
  const reply = nudgeText(level, c, moment);
  if (last) await finish({ ...s, level }, false, level === 4 ? 'the name was given' : 'all the allowed nudges were used');
  return { ok: true, level, done: last, reply, wait_seconds: wait, moment: moment ? moment.source : null };
}

// Someone the patient knows has come into view (the camera, standing in for the glasses). Memora says nothing: it lets the patient try to
// place them. If they do not, and the team's waiting time passes, the usual gentle nudges follow. A person who has passed away, a person
// seen a moment ago, or a switched-off setting starts nothing.
export async function startRecallFor(id, contactId) {
  const set = await getSettings(id);
  if (!set.enabled) return { started: false, reason: 'off' };
  const c = (await q('SELECT id, name, relationship, designation, circle, mention FROM contacts WHERE id=$1 AND patient_id=$2', [contactId, id])).rows[0];
  if (!c) return { started: false, reason: 'unknown_person' };
  const all = (await q('SELECT id, name, relationship FROM contacts WHERE patient_id=$1', [id])).rows;
  if (parseRelation(c.relationship || '', all, c.id).passed) return { started: false, reason: 'passed', contact: c };
  const open = await openSession(id);
  const extra = await personExtra(id, c.id); const wait = waitFor(set, extra);
  if (open && open.target_contact_id === c.id) return { started: false, reason: 'already', contact: c, wait_seconds: wait };
  if (open) await finish(open, false, 'someone else came into view');
  const recent = (await q("SELECT 1 FROM recall_sessions WHERE patient_id=$1 AND target_contact_id=$2 AND ended_at > now() - interval '10 minutes' LIMIT 1", [id, c.id])).rows[0];
  if (recent) return { started: false, reason: 'recent', contact: c };
  await q('INSERT INTO recall_sessions (patient_id, target_contact_id) VALUES ($1,$2)', [id, c.id]);
  return { started: true, contact: c, wait_seconds: wait, base_seconds: set.wait_seconds, extra };
}

// One spoken turn, seen through recall practice. Returns null when it has nothing to do with recall.
export async function recallTurn(id, heard) {
  const set = await getSettings(id);
  if (!set.enabled || !heard) return null;
  const s = await openSession(id);
  if (s) {
    const c = await contactOf(s);
    if (c && new RegExp(`\\b(${[c.name, firstName(c.name)].map(esc).join('|')})\\b`, 'i').test(heard)) {
      await finish(s, true); return { kind: 'recalled', reply: `Yes, that is ${c.name}. Well done, you remembered.`, recall: { active: false }, trace: [`They said the name themselves (${c.name}): practice ended with praise${s.level ? ' after ' + s.level + ' nudge' + (s.level === 1 ? '' : 's') : ', with no nudge needed'}`, 'A note was written for the caregiver'] };
    }
    const myWait = waitFor(set, c ? await personExtra(id, c.id) : 0);
    if (isHelpRequest(heard)) { const n = await nudgeNow(id, { asked: true }); if (n.ok) return { kind: 'nudge', reply: n.reply, recall: { active: !n.done, wait_seconds: myWait }, trace: [`They asked for help, so no waiting: nudge level ${n.level ?? '-'} of ${set.max_levels}`] }; }
    await q('UPDATE recall_sessions SET touched_at=now() WHERE id=$1', [s.id]);
    return { kind: 'recall', reply: 'Take your time. You are doing well.', recall: { active: true, wait_seconds: myWait }, trace: [`Still trying: waiting, nothing given away (nudge only after ${myWait}s of quiet)`] };
  }
  if (!isRecallAttempt(heard)) return null;
  const target = await findTarget(id, heard);
  if (!target) return { kind: 'recall', reply: 'Take your time. Tell me what you remember about them.', recall: { active: false }, trace: ['Trying to remember someone, but no one in the family matches the description: encouraging only'] }; // no one to look for, so nothing to nudge toward
  await q('INSERT INTO recall_sessions (patient_id, target_contact_id) VALUES ($1,$2)', [id, target.id]);
  const tWait = waitFor(set, await personExtra(id, target.id));
  return { kind: 'recall', reply: 'Take your time. There is no hurry. I think you will get it.', recall: { active: true, wait_seconds: tWait }, trace: [`Trying to remember someone: matched ${target.name} from the description (the patient is not told)`, `Encouraging and waiting: no nudge before ${tWait}s, then up to ${set.max_levels} gentle levels`] };
}
