// The people web: who the patient meets or talks about day to day. A name noticed in a diary line, a spoken note or a memory becomes
// one individual, and everything said or captured about them later builds under that same person. This reads what was written (no
// AI needed) and only trusts clear wording: "named X", "met X", "X is my friend", "X has a girlfriend named Y". Nothing is guessed.
import { q } from './db.js';

const REL = 'friend|girlfriend|boyfriend|neighbou?r|colleague|classmate|cousin|uncle|aunt|teacher|doctor|nurse|helper|wife|husband|brother|sister|mother|father|son|daughter|grandson|granddaughter';
const NAME = '[A-Z][a-z]{2,}';
// Capitalised words that are not people.
const NOT_NAMES = new Set(['The', 'She', 'Her', 'His', 'They', 'Their', 'Today', 'Yesterday', 'Tomorrow', 'Tonight', 'Uh', 'Um', 'Oh', 'Yes', 'Well', 'And', 'But', 'Then', 'This', 'That', 'There', 'Memora', 'Patient',
  'English', 'Kannada', 'Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Marathi', 'Urdu', 'Bengali', 'Gujarati', 'Punjabi', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'Home', 'Garden', 'Temple', 'Market', 'Park', 'Doctor', 'Mrs', 'Mister', 'Missus']);
const key = (n) => n.toLowerCase();

// Names in one piece of text, each with how they were described, and links between people named together.
export function extractPeople(text, ignore = new Set()) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const people = new Map(); // key -> { name, relation }
  const links = [];
  const ok = (n) => n && !NOT_NAMES.has(n) && !ignore.has(key(n));
  const add = (n, relation) => { if (!ok(n)) return null; const k = key(n); const cur = people.get(k) || { name: n, relation: null }; if (relation && !cur.relation) cur.relation = relation; people.set(k, cur); return k; };

  for (const m of t.matchAll(new RegExp(`\\b(?:named|called|name is|name was)\\s+(${NAME})`, 'g'))) add(m[1]);
  for (const m of t.matchAll(new RegExp(`\\b(?:met|meet|meeting|saw|spoke to|spoke with|talked to|talked with|chatted with|visited by|introduced to)\\s+(?:(?:a|an|my|the|new|old|some)\\s+)*(?:(?:person|man|woman|lady|friend)\\s+)?(?:(?:named|called)\\s+)?(${NAME})`, 'g'))) add(m[1]);
  for (const m of t.matchAll(new RegExp(`\\b(${NAME})\\s+(?:is|was)\\s+(?:an|a|my|the|his|her|our)?\\s*([a-z ]{0,24}?)\\b(${REL})\\b`, 'g'))) add(m[1], `${(m[2] || '').trim() ? `${m[2].trim()} ` : ''}${m[3]}`.trim());
  // "Shakti has a girlfriend named Manojna": two people, and how they are related as written.
  for (const m of t.matchAll(new RegExp(`\\b(${NAME})\\b[^.!?]{0,40}?\\b(?:has|have|had|with|and)?\\s*(?:a|an|his|her|the)?\\s*(${REL})\\s+(?:named|called)\\s+(${NAME})`, 'g'))) {
    const a = add(m[1]); const b = add(m[3], `${m[2]} of ${m[1]}`);
    if (a && b && a !== b) links.push([a, b, m[2]]);
  }
  const names = [...people.keys()];
  if (names.length > 1) {
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        if (!links.some(([x, y]) => (x === names[i] && y === names[j]) || (x === names[j] && y === names[i]))) links.push([names[i], names[j], 'mentioned together']);
      }
    }
  }
  return { people, links };
}

const locks = new Map();
// Bring the people web up to date with the diary and the memories. It can run any time: it re-reads the sources, keeps what a person has
// decided (confirmed, dismissed, added to People), and drops people noticed only in lines that no longer exist.
export function syncAcquaintances(id) {
  const run = (locks.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
    const patient = (await q('SELECT name FROM patients WHERE id=$1', [id])).rows[0]; if (!patient) return { people: 0 };
    const contacts = (await q('SELECT id, name FROM contacts WHERE patient_id=$1', [id])).rows;
    const promoted = new Set((await q('SELECT name_key FROM acquaintances WHERE patient_id=$1 AND contact_id IS NOT NULL', [id])).rows.map((r) => r.name_key));
    const places = (await q('SELECT label FROM places WHERE patient_id=$1', [id])).rows;
    const ignore = new Set([...patient.name.split(/\s+/), ...contacts.flatMap((c) => c.name.split(/\s+/)), ...places.flatMap((p) => p.label.split(/\s+/))].map(key).filter((k) => !promoted.has(k)));
    const entries = (await q('SELECT id, ts, text FROM entries WHERE patient_id=$1 ORDER BY ts DESC LIMIT 300', [id])).rows;
    const mems = (await q("SELECT id, created_at AS ts, text FROM memories WHERE patient_id=$1 AND status IN ('active','candidate') AND predicate NOT IN ('background','routine','communication') ORDER BY id DESC LIMIT 300", [id])).rows;

    const found = new Map(); const links = new Map();
    const note = (k, p, table, row) => {
      const f = found.get(k) || { name: p.name, relation: null, src: new Map(), days: new Set(), first: null, last: null };
      if (p.relation && !f.relation) f.relation = p.relation;
      f.src.set(`${table}:${row.id}`, { table, id: row.id, ts: row.ts }); f.days.add(new Date(row.ts).toISOString().slice(0, 10));
      const ts = new Date(row.ts); if (!f.first || ts < f.first) f.first = ts; if (!f.last || ts > f.last) f.last = ts;
      found.set(k, f);
    };
    for (const [table, rows] of [['entries', entries], ['memories', mems]]) {
      for (const row of rows) {
        const { people, links: ls } = extractPeople(row.text, ignore);
        for (const [k, p] of people) note(k, p, table, row);
        for (const [a, b, type] of ls) links.set(a < b ? `${a}|${b}|${type}` : `${b}|${a}|${type}`, [a, b, type]);
      }
    }
    // Once someone is known, any later line or memory that simply uses their name belongs to them too, however it is worded.
    const known = new Map([...found].map(([k, f]) => [k, f.name]));
    for (const r of (await q("SELECT name, name_key FROM acquaintances WHERE patient_id=$1 AND status <> 'dismissed'", [id])).rows) if (!known.has(r.name_key) && !ignore.has(r.name_key)) known.set(r.name_key, r.name);
    for (const [table, rows] of [['entries', entries], ['memories', mems]]) {
      for (const row of rows) for (const [k, name] of known) if (new RegExp(`\\b${name}\\b`, 'i').test(row.text) && !found.get(k)?.src.has(`${table}:${row.id}`)) note(k, { name, relation: null }, table, row);
    }
    const ids = new Map();
    for (const [k, f] of found) {
      const r = (await q(`INSERT INTO acquaintances (patient_id, name, name_key, relation_hint, first_seen, last_seen, mentions, days) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (patient_id, name_key) DO UPDATE SET relation_hint=COALESCE(EXCLUDED.relation_hint, acquaintances.relation_hint), first_seen=EXCLUDED.first_seen, last_seen=EXCLUDED.last_seen, mentions=EXCLUDED.mentions, days=EXCLUDED.days
        RETURNING id`, [id, f.name, k, f.relation, f.first, f.last, f.src.size, f.days.size])).rows[0];
      ids.set(k, r.id);
    }
    await q('DELETE FROM acquaintance_links WHERE patient_id=$1', [id]);
    await q('DELETE FROM acquaintance_mentions WHERE acquaintance_id IN (SELECT id FROM acquaintances WHERE patient_id=$1)', [id]);
    for (const [k, f] of found) for (const s of f.src.values()) await q('INSERT INTO acquaintance_mentions (acquaintance_id, source_table, source_id, ts) VALUES ($1,$2,$3,$4)', [ids.get(k), s.table, s.id, s.ts]);
    for (const [a, b, type] of links.values()) if (ids.has(a) && ids.has(b)) await q('INSERT INTO acquaintance_links (patient_id, a_id, b_id, type) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, ids.get(a), ids.get(b), type]);
    // someone only ever noticed in lines that are gone, and never decided on, is no longer there
    await q("DELETE FROM acquaintances WHERE patient_id=$1 AND status='noticed' AND contact_id IS NULL AND snapshot_id IS NULL AND NOT (id = ANY($2::bigint[]))", [id, [...ids.values()]]);
    return { people: found.size };
  });
  locks.set(id, run);
  return run;
}

// Everything about one patient's people web, for the screens: each person with what is known and what they are connected to.
export async function readAcquaintances(id) {
  const people = (await q(`SELECT id, name, relation_hint, first_seen, last_seen, mentions, days, status, contact_id, decided_by, snapshot_id
                             FROM acquaintances WHERE patient_id=$1 AND status <> 'dismissed' ORDER BY last_seen DESC NULLS LAST, id DESC`, [id])).rows;
  const mentions = (await q('SELECT m.acquaintance_id, m.source_table, m.source_id, m.ts FROM acquaintance_mentions m JOIN acquaintances a ON a.id=m.acquaintance_id WHERE a.patient_id=$1 ORDER BY m.ts DESC', [id])).rows;
  const eIds = [...new Set(mentions.filter((m) => m.source_table === 'entries').map((m) => m.source_id))];
  const mIds = [...new Set(mentions.filter((m) => m.source_table === 'memories').map((m) => m.source_id))];
  const marks = (n) => Array.from({ length: n }, (_, i) => `$${i + 1}`).join(',');
  const entries = eIds.length ? (await q(`SELECT id, text, ts FROM entries WHERE id IN (${marks(eIds.length)})`, eIds)).rows : [];
  const mems = mIds.length ? (await q(`SELECT id, text, status FROM memories WHERE id IN (${marks(mIds.length)})`, mIds)).rows : [];
  const links = (await q('SELECT a_id, b_id, type FROM acquaintance_links WHERE patient_id=$1', [id])).rows;
  const joined = (await q("SELECT id, to_id, from_name, evidence FROM person_merges WHERE patient_id=$1 AND status='active'", [id])).rows;
  const nameOf = new Map(people.map((p) => [String(p.id), p.name]));
  const mine = (p, table) => mentions.filter((m) => String(m.acquaintance_id) === String(p.id) && m.source_table === table);
  return {
    people: people.map((p) => ({
      ...p,
      linked: joined.filter((j) => String(j.to_id) === String(p.id)).map((j) => ({ id: j.id, from_name: j.from_name, evidence: j.evidence })),
      memories: mine(p, 'memories').map((m) => mems.find((x) => String(x.id) === String(m.source_id))).filter(Boolean).map((x) => ({ id: x.id, text: x.text, status: x.status })),
      lines: mine(p, 'entries').map((m) => entries.find((x) => String(x.id) === String(m.source_id))).filter(Boolean).map((x) => ({ id: x.id, text: x.text, ts: x.ts })),
      connected: links.filter((l) => String(l.a_id) === String(p.id) || String(l.b_id) === String(p.id)).map((l) => {
        const other = String(l.a_id) === String(p.id) ? l.b_id : l.a_id;
        return { id: other, name: nameOf.get(String(other)), type: l.type };
      }).filter((c) => c.name),
    })),
    links: links.filter((l) => nameOf.has(String(l.a_id)) && nameOf.has(String(l.b_id))),
  };
}
