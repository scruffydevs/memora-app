// The family web, built from the patient's own records. Nothing here is stored: the web is worked out again from the
// people, places, profile, memories and diary every time it is asked for, so it grows by itself as records are added.
//   people   each contact is placed from the words of their relationship ("Daughter", "Meera's husband", "Son of Meera, late")
//   themes   the places and the likes in the patient file
//   facts    a person's note, what the memories say about them, and what the diary says when it mentions them
//   links    people to people by kinship; a person to a theme when their own words meet the theme
import { addPerson } from '../web/src/familyWeb.js';

const KIN = [ // [pattern, relation key, order to place in]
  [/\b(husband|wife|spouse|partner)\b/, 'spouse', 1],
  [/\b(father|mother|dad|mom|mum|parent|appa|amma)\b/, 'parent', 1],
  [/\b(brother|sister|sibling)\b/, 'sibling', 2],
  [/\b(son|daughter|child|kid)\b(?!-in)/, 'child', 3],
  [/\b(son|daughter)-in-law\b|\bin-law\b/, 'inlaw', 4],
  [/\b(grandson|granddaughter|grandchild|grandchildren|grandkid)\b/, 'grandchild', 5],
  [/\b(doctor|dr|neurologist|physician|clinician|gp|psychiatrist|specialist)\b/, 'doctor', 6],
  [/\b(carer|caregiver|nurse|helper|maid|aide|attendant)\b/, 'carer', 6],
  [/\b(friend|neighbour|neighbor|colleague|teacher|relative|cousin|uncle|aunt)\b/, 'friend', 6],
];
const PASSED = /\b(late|passed away|passed|deceased|no more)\b/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const firstName = (name) => String(name).split(/\s+/).find((p) => p.length > 2 && !/^(dr|mr|mrs|ms)\.?$/i.test(p)) || String(name);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
const words = (s) => String(s || '').toLowerCase().match(/[a-z]{3,}/g) || [];
const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

// What a relationship line says: the kind of relation, who it is relative to (another contact named in it), and whether they have passed away.
export function parseRelation(text, contacts, selfId) {
  const raw = String(text || ''); const low = raw.toLowerCase();
  const anchor = contacts.find((c) => c.id !== selfId && new RegExp(`\\b(${[c.name, firstName(c.name)].map((x) => esc(x.toLowerCase())).join('|')})\\b`).test(low)) || null;
  const body = anchor ? low.replace(new RegExp(`\\b(${[anchor.name, firstName(anchor.name)].map((x) => esc(x.toLowerCase())).join('|')})('s)?\\b`, 'g'), ' ') : low;
  const hit = KIN.find(([re]) => re.test(body));
  return { kind: hit ? hit[1] : 'friend', order: hit ? hit[2] : 7, known: Boolean(hit), anchorId: anchor ? anchor.id : null, passed: PASSED.test(low) };
}

const label = (text, fallback) => { const t = String(text || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : fallback; };

// input: { patient:{id,name}, contacts:[{id,name,relationship,mention}], places:[{id,label}], likes:[], calming:[],
//          memories:[{text, subject_type, subject_id}], entries:[{id,text,contacts:[contactId]}] }
export function buildFamily(input) {
  const { patient, contacts = [], places = [], likes = [], calming = [], memories = [], entries = [] } = input;
  let state = { people: [{ id: 'patient', label: patient.name, relation: 'Patient', gen: 0, group: 'family', facts: [], ...(patient.photo_id ? { photoId: patient.photo_id } : {}) }], themes: [], edges: [] };
  const idOf = new Map(); // contact id -> node id
  const how = new Map(); // node id -> what it was linked to, in words
  const parsed = new Map(contacts.map((c) => {
    const p = parseRelation(c.relationship || c.designation, contacts, c.id);
    if (c.circle === 'carer' && !p.known) { p.kind = 'carer'; p.order = 6; } // an assigned carer is care, whatever their job is called
    return [c.id, p];
  }));
  const order = [...contacts].sort((a, b) => parsed.get(a.id).order - parsed.get(b.id).order || a.name.localeCompare(b.name));

  const place = (c, p, rel, toNode) => {
    const out = addPerson(state, { name: c.name, relation: rel, toId: toNode, passed: p.passed });
    state = out.state;
    const node = state.people.find((x) => x.id === out.id);
    node.relation = label(c.relationship || c.designation, 'In their life'); node.contactId = c.id; delete node.added;
    if (c.designation) node.designation = c.designation; // what they do, for a carer: shown under their name
    if (c.circle && c.circle !== 'other') node.circle = c.circle; // close family or an assigned carer
    if (c.photo_id) node.photoId = c.photo_id;
    idOf.set(c.id, out.id); how.set(out.id, out.linked);
    return node;
  };
  const patientNode = 'patient';
  const childOfPatient = () => state.people.filter((x) => x.gen === 1 && x.group === 'family' && state.edges.some((e) => e.type === 'parent' && e.source === patientNode && e.target === x.id));
  // Someone described through another person ("Meera's son") waits until that person has been placed.
  const queue = [...order]; const rounds = new Map();
  while (queue.length) {
    const c = queue.shift(); const p = parsed.get(c.id);
    const wait = p.anchorId && !idOf.has(p.anchorId) && queue.some((x) => x.id === p.anchorId) && (rounds.get(c.id) || 0) < contacts.length;
    if (wait) { rounds.set(c.id, (rounds.get(c.id) || 0) + 1); queue.push(c); continue; }
    const anchor = p.anchorId && idOf.has(p.anchorId) ? idOf.get(p.anchorId) : null;
    if (p.kind === 'inlaw') {
      const kids = childOfPatient(); const to = anchor || (kids.length === 1 ? kids[0].id : null);
      if (to) place(c, p, 'spouse', to);
      else { const n = place(c, p, 'friend', patientNode); n.gen = 1; n.group = 'family'; state.edges[state.edges.length - 1].type = 'family'; }
    } else if (p.kind === 'grandchild') {
      const kids = childOfPatient(); const to = anchor || (kids.length === 1 ? kids[0].id : null);
      if (to) place(c, p, 'child', to);
      else { const n = place(c, p, 'friend', patientNode); n.gen = 2; n.group = 'family'; state.edges[state.edges.length - 1].type = 'family'; }
    } else {
      place(c, p, p.kind, anchor || patientNode);
    }
  }

  // Themes: the places and the likes that matter to them.
  const addTheme = (text, kind) => {
    const t = clip(text, 40); if (!t) return null;
    const existing = state.themes.find((x) => x.label.toLowerCase() === t.toLowerCase()); if (existing) return existing;
    const th = { id: `t-${slug(t)}-${state.themes.length}`, label: t, kind };
    state.themes.push(th); state.edges.push({ source: patientNode, target: th.id, type: 'about' }); return th;
  };
  for (const p of places) addTheme(p.label, 'place');
  for (const l of [...likes, ...calming]) addTheme(l, 'like');

  // Facts and links from what has been written about each person.
  const factsOf = new Map(contacts.map((c) => [c.id, []]));
  for (const c of contacts) if (c.mention && c.mention.trim()) factsOf.get(c.id).push(clip(c.mention, 110));
  for (const m of memories) if (m.subject_type === 'contact' && factsOf.has(Number(m.subject_id))) factsOf.get(Number(m.subject_id)).push(clip(m.text, 110));
  const said = new Map(contacts.map((c) => [c.id, [c.mention || '', ...memories.filter((m) => m.subject_type === 'contact' && Number(m.subject_id) === c.id).map((m) => m.text)]]));
  for (const e of entries) for (const cid of e.contacts || []) if (factsOf.has(cid)) { const f = factsOf.get(cid); if (f.length < 6) f.push(clip(e.text, 110)); said.get(cid).push(e.text); }
  const meets = (text, theme) => {
    const ws = words(theme.label).map(stem); const hay = new Set(words(text).map(stem));
    const key = ws.filter((w) => w.length >= 4); return key.length > 0 && key.every((w) => hay.has(w));
  };
  let themeLinks = 0;
  for (const c of contacts) {
    const node = idOf.get(c.id); const text = said.get(c.id).join(' . ');
    for (const th of state.themes) if (meets(text, th)) { state.edges.push({ source: node, target: th.id, type: 'about' }); themeLinks++; }
  }
  const seen = new Set();
  for (const p of state.people) { if (p.contactId != null) p.facts = [...new Set(factsOf.get(p.contactId) || [])].slice(0, 6); }
  const edges = state.edges.filter((e) => { const k = `${e.type}|${[e.source, e.target].sort().join('|')}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const people = state.people.map((p) => ({ ...p, how: how.get(p.id) || null }));
  return { people, themes: state.themes, edges, stats: { people: contacts.length, themes: state.themes.length, themeLinks } };
}
