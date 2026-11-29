// The family web: the people in a patient's life and the things that connect them, with sample data for now.
// Two ideas live here, both pure and testable:
//   1. adding a person: they are placed in the right generation and connected to the people they would be connected to
//   2. spreading activation: a question lights up the people and themes it touches, and the glow spreads along the links,
//      weaker with each step. What lights up is the pool of context an AI model would be given.
// Later the people come from the patient's own records; the logic here stays the same.

export const SAMPLE = {
  people: [
    { id: 'lakshmi', label: 'Lakshmi Devi', relation: 'Patient', gen: 0, group: 'family', facts: ['Retired school teacher in Mysuru', 'Loves old Kannada film songs', 'Prays every morning'] },
    { id: 'raghav', label: 'Raghav Rao', relation: 'Husband', gen: 0, group: 'family', passed: 2019, facts: ['Taught maths at the same school', 'Sang in the evenings', 'Passed away in 2019'] },
    { id: 'venkatesh', label: 'Venkatesh Iyer', relation: 'Father', gen: -1, group: 'family', passed: 1998, facts: ['A temple priest', 'Passed away in 1998'] },
    { id: 'sharada', label: 'Sharada', relation: 'Mother', gen: -1, group: 'family', passed: 2005, facts: ['Taught her to cook', 'Passed away in 2005'] },
    { id: 'gopal', label: 'Gopal', relation: 'Brother', gen: 0, group: 'family', facts: ['Lives in Mysuru', 'Visits at festivals'] },
    { id: 'meera', label: 'Meera', relation: 'Daughter', gen: 1, group: 'family', facts: ['Visits on Sundays', 'Lives in Bengaluru', 'Brings filter coffee'] },
    { id: 'karthik', label: 'Karthik', relation: 'Son-in-law', gen: 1, group: 'family', facts: ['Drives Meera to visit'] },
    { id: 'suresh', label: 'Suresh', relation: 'Son', gen: 1, group: 'family', facts: ['Calls every evening', 'Lives in Hyderabad'] },
    { id: 'priya', label: 'Priya', relation: 'Daughter-in-law', gen: 1, group: 'family', facts: ['Sends photos of the children'] },
    { id: 'aarav', label: 'Aarav', relation: 'Grandson', gen: 2, group: 'family', facts: ['Shows her photos on the phone', 'Likes her stories'] },
    { id: 'diya', label: 'Diya', relation: 'Granddaughter', gen: 2, group: 'family', facts: ['Plays the harmonium with her'] },
    { id: 'kavya', label: 'Kavya', relation: 'Granddaughter', gen: 2, group: 'family', facts: ['Draws pictures for her'] },
    { id: 'anitha', label: 'Anitha', relation: 'Neighbour', gen: 0, group: 'care', facts: ['Brings jasmine flowers from the market', 'Sits with her in the garden'] },
    { id: 'ramesh', label: 'Ramesh', relation: 'Old friend, fellow teacher', gen: 0, group: 'care', facts: ['Calls on her birthday'] },
    { id: 'sunita', label: 'Sunita', relation: 'Home carer', gen: 0, group: 'care', facts: ['Comes each morning', 'Knows she likes tea at four'] },
    { id: 'drrao', label: 'Dr Rao', relation: 'Neurologist', gen: 0, group: 'care', facts: ['Reviews her medicines every three months'] },
  ],
  themes: [
    { id: 't-garden', label: 'The garden' }, { id: 't-music', label: 'Old film songs' }, { id: 't-tea', label: 'Tea at four' }, { id: 't-flowers', label: 'Jasmine flowers' },
    { id: 't-sundays', label: 'Sundays' }, { id: 't-mysuru', label: 'Mysuru' }, { id: 't-temple', label: 'The temple' }, { id: 't-school', label: 'The school' },
  ],
  edges: [
    ['lakshmi', 'raghav', 'spouse'], ['meera', 'karthik', 'spouse'], ['suresh', 'priya', 'spouse'], ['venkatesh', 'sharada', 'spouse'],
    ['venkatesh', 'lakshmi', 'parent'], ['sharada', 'lakshmi', 'parent'], ['venkatesh', 'gopal', 'parent'], ['sharada', 'gopal', 'parent'],
    ['lakshmi', 'meera', 'parent'], ['raghav', 'meera', 'parent'], ['lakshmi', 'suresh', 'parent'], ['raghav', 'suresh', 'parent'],
    ['meera', 'aarav', 'parent'], ['karthik', 'aarav', 'parent'], ['meera', 'diya', 'parent'], ['karthik', 'diya', 'parent'], ['suresh', 'kavya', 'parent'], ['priya', 'kavya', 'parent'],
    ['lakshmi', 'gopal', 'sibling'],
    ['lakshmi', 'anitha', 'friend'], ['lakshmi', 'ramesh', 'friend'], ['lakshmi', 'sunita', 'care'], ['lakshmi', 'drrao', 'care'],
    ['lakshmi', 't-music', 'about'], ['raghav', 't-music', 'about'], ['diya', 't-music', 'about'], ['lakshmi', 't-garden', 'about'], ['anitha', 't-garden', 'about'], ['aarav', 't-garden', 'about'],
    ['anitha', 't-flowers', 'about'], ['t-flowers', 't-garden', 'about'], ['lakshmi', 't-tea', 'about'], ['sunita', 't-tea', 'about'], ['meera', 't-sundays', 'about'],
    ['lakshmi', 't-mysuru', 'about'], ['gopal', 't-mysuru', 'about'], ['lakshmi', 't-temple', 'about'], ['venkatesh', 't-temple', 'about'], ['lakshmi', 't-school', 'about'], ['raghav', 't-school', 'about'], ['ramesh', 't-school', 'about'],
  ].map(([source, target, type]) => ({ source, target, type })),
};

// How a new person relates to the one they are added to. `gen` is the step from that person.
export const RELATIONS = {
  spouse: { label: 'Husband or wife', type: 'spouse', gen: 0, group: 'family' },
  child: { label: 'Child', type: 'parent', gen: 1, group: 'family', down: true },
  parent: { label: 'Parent', type: 'parent', gen: -1, group: 'family' },
  sibling: { label: 'Brother or sister', type: 'sibling', gen: 0, group: 'family' },
  friend: { label: 'Friend or neighbour', type: 'friend', gen: 0, group: 'care' },
  carer: { label: 'Carer', type: 'care', gen: 0, group: 'care' },
  doctor: { label: 'Doctor', type: 'care', gen: 0, group: 'care' },
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'person';
const has = (edges, a, b, type) => edges.some((e) => e.type === type && ((e.source === a && e.target === b) || (e.source === b && e.target === a && (type === 'spouse' || type === 'sibling'))));

// Add a person and connect them to everyone they would be connected to. Returns the new state and what was linked, in words.
// A child of a couple joins both parents; a brother or sister joins the same parents; a new husband or wife is not guessed at.
export function addPerson(state, { name, relation, toId, passed = false }) {
  const rel = RELATIONS[relation];
  const to = state.people.find((p) => p.id === toId);
  if (!rel || !to || !String(name).trim()) throw new Error('bad_person');
  let id = slug(name); let n = 2;
  while (state.people.some((p) => p.id === id) || state.themes.some((t) => t.id === id)) id = `${slug(name)}-${n++}`;
  const person = { id, label: String(name).trim(), relation: ({ spouse: 'Husband or wife', child: 'Child', parent: 'Parent', sibling: 'Sibling', friend: 'Friend', carer: 'Carer', doctor: 'Doctor' })[relation], gen: to.gen + rel.gen, group: rel.group, facts: [], ...(passed ? { passed: true } : {}), added: true };
  const edges = [...state.edges]; const linked = [`${to.label} (${rel.label.toLowerCase()})`];

  if (relation === 'child') {
    edges.push({ source: to.id, target: id, type: 'parent' });
    for (const e of state.edges) if (e.type === 'spouse' && (e.source === to.id || e.target === to.id)) { // the other parent
      const other = e.source === to.id ? e.target : e.source;
      edges.push({ source: other, target: id, type: 'parent' }); linked.push(`${state.people.find((p) => p.id === other).label} (the other parent)`);
    }
  } else if (relation === 'parent') {
    edges.push({ source: id, target: to.id, type: 'parent' });
  } else if (relation === 'sibling') {
    edges.push({ source: to.id, target: id, type: 'sibling' });
    for (const e of state.edges) if (e.type === 'parent' && e.target === to.id) { // the same parents
      edges.push({ source: e.source, target: id, type: 'parent' }); linked.push(`${state.people.find((p) => p.id === e.source).label} (parent)`);
    }
  } else {
    edges.push({ source: to.id, target: id, type: rel.type });
  }
  // everyone the patient's circle shares: a carer or friend also connects to the patient when added to someone else
  const patient = state.people.find((p) => p.relation === 'Patient');
  if (patient && rel.group === 'care' && to.id !== patient.id && !has(edges, patient.id, id, rel.type)) { edges.push({ source: patient.id, target: id, type: rel.type }); linked.push(`${patient.label} (the patient)`); }
  return { state: { ...state, people: [...state.people, person], edges }, id, linked };
}

// ---------- spreading activation ----------
const WEIGHT = { spouse: 0.9, parent: 0.8, sibling: 0.7, friend: 0.62, care: 0.58, about: 0.78 };
const STOP = new Set('who what when where which how does did was were are the and for with from that this about tell and her his she him they them their has have had any all can could would should our your you not'.split(' '));
const words = (s) => [...new Set(String(s || '').toLowerCase().match(/[a-z]{3,}/g) || [])].filter((w) => !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));

// Which nodes does the question point at, and how strongly. A name or a theme scores highest, a relation next, a fact last.
export function matchSeeds(query, nodes) {
  const q = words(query); if (!q.length) return [];
  const out = [];
  for (const n of nodes) {
    const label = words(n.label); const rel = words(n.relation); const facts = (n.facts || []).flatMap(words);
    const hit = (list) => q.filter((w) => list.includes(w));
    let score = 0; let why = '';
    if (hit(label).length) { score = 1; why = `name matches “${hit(label)[0]}”`; }
    else if (hit(rel).length) { score = 0.92; why = `is the ${hit(rel)[0]}`; }
    else if (hit(facts).length) { score = 0.78; why = `mentions “${hit(facts)[0]}”`; }
    if (score) out.push({ id: n.id, score, why });
  }
  return out;
}

// Light up the seeds, then let the glow spread along the links, losing strength at every step.
// Returns a Map: id -> { a (0..1), hop (0 for a seed), via (the node it came from), type (the link it came along) }.
export function spread(edges, seeds, { decay = 0.62, hops = 3, floor = 0.12 } = {}) {
  const act = new Map(); for (const s of seeds) act.set(s.id, { a: s.score, hop: 0, via: null, type: null, why: s.why });
  const adj = new Map();
  for (const e of edges) { (adj.get(e.source) || adj.set(e.source, []).get(e.source)).push([e.target, e.type]); (adj.get(e.target) || adj.set(e.target, []).get(e.target)).push([e.source, e.type]); }
  for (let h = 1; h <= hops; h++) {
    const next = [];
    for (const [id, st] of act) {
      if (st.hop !== h - 1) continue;
      for (const [other, type] of adj.get(id) || []) {
        const a = st.a * decay * (WEIGHT[type] ?? 0.5);
        const cur = act.get(other);
        if (a >= floor && (!cur || a > cur.a + 1e-9) && !(cur && cur.hop === 0)) next.push([other, { a, hop: h, via: id, type }]);
      }
    }
    for (const [id, st] of next) { const cur = act.get(id); if (!cur || st.a > cur.a) act.set(id, st); }
  }
  return act;
}

// The way the glow reached a node, from the seed, in words: "Anitha → Jasmine flowers → The garden".
export function pathTo(act, id, byId) {
  const names = []; let cur = id; let guard = 0;
  while (cur && guard++ < 8) { names.unshift(byId.get(cur)?.label ?? cur); cur = act.get(cur)?.via; }
  return names;
}

// What an AI model would be handed: the lit nodes, strongest first, each with what is known about them.
export function contextPool(nodes, edges, act, { limit = 10 } = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rows = [...act.entries()].map(([id, st]) => ({ id, ...st, node: byId.get(id) })).filter((r) => r.node).sort((a, b) => b.a - a.a || a.hop - b.hop).slice(0, limit);
  return rows.map((r) => {
    const n = r.node;
    const links = edges.filter((e) => e.source === n.id || e.target === n.id).map((e) => byId.get(e.source === n.id ? e.target : e.source)).filter(Boolean).slice(0, 4).map((x) => x.label);
    const line = n.relation
      ? `${n.label} (${n.relation}${n.passed ? `, passed away${typeof n.passed === 'number' ? ` ${n.passed}` : ''}` : ''}): ${(n.facts || []).join('; ') || 'nothing recorded yet'}`
      : `${n.label} (a theme linked to ${links.join(', ') || 'no one yet'})`;
    return { id: r.id, a: r.a, hop: r.hop, path: pathTo(act, r.id, byId), why: r.why || null, type: r.type, line, label: n.label, kind: n.relation ? 'person' : 'theme' };
  });
}
