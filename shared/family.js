// The family web, built from the patient's own records. Nothing here is stored: the web is worked out again from the
// people every time it is asked for, so it grows by itself as people are added.
//   people   each contact is placed from the words of their relationship ("Daughter", "Meera's husband", "Son of Meera, late")
//   links    people to people by kinship or care relationship
// It deliberately does not show diary entries, preferences, places, or learned memories. Those belong in the
// patient file and memory layer, not in a family relationship map.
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
const firstName = (name) => String(name).split(/\s+/).find((p) => p.length > 2 && !/^(dr|mr|mrs|ms)\.?$/i.test(p)) || String(name);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

// What a relationship line says: the kind of relation, who it is relative to (another contact named in it), and whether they have passed away.
export function parseRelation(text, contacts, selfId) {
  const raw = String(text || ''); const low = raw.toLowerCase();
  const anchor = contacts.find((c) => c.id !== selfId && new RegExp(`\\b(${[c.name, firstName(c.name)].map((x) => esc(x.toLowerCase())).join('|')})\\b`).test(low)) || null;
  const body = anchor ? low.replace(new RegExp(`\\b(${[anchor.name, firstName(anchor.name)].map((x) => esc(x.toLowerCase())).join('|')})('s)?\\b`, 'g'), ' ') : low;
  const hit = KIN.find(([re]) => re.test(body));
  return { kind: hit ? hit[1] : 'friend', order: hit ? hit[2] : 7, known: Boolean(hit), anchorId: anchor ? anchor.id : null, passed: PASSED.test(low) };
}

const label = (text, fallback) => { const t = String(text || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : fallback; };

// input: { patient:{id,name}, contacts:[{id,name,relationship}] }
export function buildFamily(input) {
  const { patient, contacts = [] } = input;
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

  const seen = new Set();
  const edges = state.edges.filter((e) => { const k = `${e.type}|${[e.source, e.target].sort().join('|')}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const people = state.people.map((p) => ({ ...p, how: how.get(p.id) || null }));
  return { people, themes: [], edges, stats: { people: contacts.length, themes: 0 } };
}
