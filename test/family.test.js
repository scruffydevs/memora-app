// The family web: adding people in the right place, and spreading activation for the context pool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE, RELATIONS, addPerson, matchSeeds, spread, pathTo, contextPool } from '../web/src/familyWeb.js';

const nodes = [...SAMPLE.people, ...SAMPLE.themes];
const byId = new Map(nodes.map((n) => [n.id, n]));
const state = () => ({ people: SAMPLE.people.map((p) => ({ ...p })), themes: SAMPLE.themes, edges: SAMPLE.edges.map((e) => ({ ...e })) });

test('the sample family is consistent: every link joins two real nodes, generations agree with the links', () => {
  for (const e of SAMPLE.edges) assert.ok(byId.has(e.source) && byId.has(e.target), `${e.source} -> ${e.target}`);
  for (const e of SAMPLE.edges) {
    const a = byId.get(e.source); const b = byId.get(e.target);
    if (e.type === 'parent') assert.equal(b.gen, a.gen + 1, `${a.label} is a generation above ${b.label}`);
    if (e.type === 'spouse' || e.type === 'sibling') assert.equal(a.gen, b.gen, `${a.label} and ${b.label} share a generation`);
  }
  assert.equal(SAMPLE.people.filter((p) => p.relation === 'Patient').length, 1);
  assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length);
});

test('adding a child puts them a generation down and joins both parents', () => {
  const { state: s, id, linked } = addPerson(state(), { name: 'Isha', relation: 'child', toId: 'meera' });
  const isha = s.people.find((p) => p.id === id);
  assert.equal(isha.gen, 2);
  assert.equal(isha.group, 'family');
  assert.ok(isha.added);
  const parents = s.edges.filter((e) => e.type === 'parent' && e.target === id).map((e) => e.source).sort();
  assert.deepEqual(parents, ['karthik', 'meera'], 'the other parent is found through the spouse link');
  assert.ok(linked.some((l) => /Karthik/.test(l)));
});

test('adding a brother or sister joins the same parents; a parent goes a generation up', () => {
  const sib = addPerson(state(), { name: 'Anil', relation: 'sibling', toId: 'meera' });
  assert.equal(sib.state.people.find((p) => p.id === sib.id).gen, 1);
  assert.deepEqual(sib.state.edges.filter((e) => e.type === 'parent' && e.target === sib.id).map((e) => e.source).sort(), ['lakshmi', 'raghav']);
  assert.ok(sib.state.edges.some((e) => e.type === 'sibling' && e.source === 'meera' && e.target === sib.id));
  const par = addPerson(state(), { name: 'Old Mr Rao', relation: 'parent', toId: 'raghav', passed: true });
  const p = par.state.people.find((x) => x.id === par.id);
  assert.equal(p.gen, -1);
  assert.ok(p.passed);
  assert.ok(par.state.edges.some((e) => e.type === 'parent' && e.source === par.id && e.target === 'raghav'));
});

test('friends and carers go to the care circle, and a carer added to someone else also joins the patient', () => {
  const f = addPerson(state(), { name: 'Neighbour Joy', relation: 'friend', toId: 'lakshmi' });
  assert.equal(f.state.people.find((p) => p.id === f.id).group, 'care');
  const c = addPerson(state(), { name: 'Night nurse', relation: 'carer', toId: 'meera' });
  assert.ok(c.state.edges.some((e) => e.type === 'care' && e.source === 'meera' && e.target === c.id));
  assert.ok(c.state.edges.some((e) => e.type === 'care' && e.source === 'lakshmi' && e.target === c.id), 'the patient is connected too');
  assert.ok(c.linked.some((l) => /patient/.test(l)));
});

test('adding keeps ids unique, refuses nonsense, and never changes the state it was given', () => {
  const base = state();
  const before = JSON.stringify(base);
  const a = addPerson(base, { name: 'Meera', relation: 'friend', toId: 'lakshmi' });
  assert.notEqual(a.id, 'meera');
  assert.equal(JSON.stringify(base), before);
  assert.throws(() => addPerson(base, { name: '  ', relation: 'child', toId: 'meera' }), /bad_person/);
  assert.throws(() => addPerson(base, { name: 'X', relation: 'cousin', toId: 'meera' }), /bad_person/);
  assert.throws(() => addPerson(base, { name: 'X', relation: 'child', toId: 'nobody' }), /bad_person/);
  assert.ok(Object.keys(RELATIONS).length >= 7);
});

test('a question points at names, relations and facts, strongest first', () => {
  const flowers = matchSeeds('Who brings the flowers?', nodes);
  const ids = flowers.map((s) => s.id);
  assert.ok(ids.includes('anitha') && ids.includes('t-flowers'));
  assert.equal(flowers.find((s) => s.id === 't-flowers').score, 1, 'a theme named in the question is a full match');
  assert.equal(flowers.find((s) => s.id === 'anitha').score, 0.78, 'a fact match is weaker');
  const husband = matchSeeds("Tell me about Lakshmi's husband", nodes);
  assert.equal(husband.find((s) => s.id === 'lakshmi').score, 1);
  assert.equal(husband.find((s) => s.id === 'raghav').score, 0.92);
  assert.deepEqual(matchSeeds('who what when where', nodes), [], 'filler words point at nothing');
});

test('activation spreads along links, weaker with every step, and never beats the seed', () => {
  const act = spread(SAMPLE.edges, [{ id: 'anitha', score: 1, why: 'x' }]);
  assert.equal(act.get('anitha').hop, 0);
  assert.equal(act.get('anitha').a, 1);
  const garden = act.get('t-garden'); const lakshmi = act.get('lakshmi');
  assert.equal(garden.hop, 1); assert.equal(lakshmi.hop, 1);
  assert.ok(garden.a < 1 && garden.a > 0.4);
  const meera = act.get('meera');
  assert.equal(meera.hop, 2, 'Meera is two steps away, through Lakshmi');
  assert.ok(meera.a < lakshmi.a, 'the glow fades with distance');
  assert.equal(meera.via, 'lakshmi');
  assert.deepEqual(pathTo(act, 'meera', byId), ['Anitha', 'Lakshmi Devi', 'Meera']);
  // too far for the floor: Anitha to Lakshmi to Suresh to Kavya fades below it
  assert.ok(act.has('suresh') && !act.has('kavya'));
  assert.ok([...act.values()].every((s) => s.a >= 0.12 || s.hop === 0), 'nothing below the floor is lit');
});

test('two seeds that meet keep the stronger glow, and more hops reach further', () => {
  const two = spread(SAMPLE.edges, [{ id: 'anitha', score: 1 }, { id: 't-flowers', score: 1 }]);
  assert.equal(two.get('t-flowers').hop, 0, 'a seed is not overwritten by a neighbour');
  assert.equal(two.get('t-flowers').a, 1);
  const short = spread(SAMPLE.edges, [{ id: 'lakshmi', score: 1 }], { hops: 1 });
  const long = spread(SAMPLE.edges, [{ id: 'lakshmi', score: 1 }], { hops: 3 });
  assert.ok(long.size > short.size);
  assert.ok(!short.has('aarav') && long.has('aarav'));
});

test('the context pool is what a model would be handed: strongest first, with facts, paths and who has passed away', () => {
  const act = spread(SAMPLE.edges, matchSeeds('Who brings jasmine flowers?', nodes));
  const pool = contextPool(nodes, SAMPLE.edges, act, { limit: 6 });
  assert.ok(pool.length <= 6);
  assert.ok(pool.every((r, i) => i === 0 || pool[i - 1].a >= r.a), 'strongest first');
  const anitha = pool.find((r) => r.id === 'anitha');
  assert.match(anitha.line, /Anitha \(Neighbour\): Brings jasmine flowers from the market/);
  assert.ok(anitha.path.length >= 1);
  const theme = pool.find((r) => r.kind === 'theme');
  assert.match(theme.line, /a theme linked to/);
  const raghav = contextPool(nodes, SAMPLE.edges, spread(SAMPLE.edges, [{ id: 'raghav', score: 1 }]), { limit: 3 }).find((r) => r.id === 'raghav');
  assert.match(raghav.line, /passed away 2019/);
});
