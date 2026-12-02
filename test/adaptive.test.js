// Memora Core, milestone 2: reading diary text into memories, candidates and review, reinforcement, adaptive ranking, feedback,
// and the answer path that now draws on the memory engine. A fake model stands in for the AI service.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAIL = 'admin@memora.test';
process.env.ADMIN_PASSWORD = 'correct horse battery';
process.env.OPENROUTER_API_KEY = ''; // tests never call a real AI service
process.env.PORTFOLIO_AI = 'off';

const { pool, q } = await import('../src/db.js');
const { runMigrations } = await import('../src/migrate.js');
const { bootstrapAdmin } = await import('../src/bootstrap.js');
const { createApp } = await import('../src/app.js');
const { resetRateLimits } = await import('../src/auth.js');
const { engine, _setModelForTests } = await import('../src/memory/engine.js');
const { extractCandidates } = await import('../src/memory/ingest.js');
const { adaptiveScore } = await import('../src/memory/context.js');
const { answerQuestion } = await import('../src/ask.js');
const { tokens, jaccard, grounded } = await import('../src/memory/text.js');

let server; let base;
before(async () => {
  await runMigrations(); await bootstrapAdmin();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await pool.end(); });

const client = () => {
  let cookie = '';
  return async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const c = sc.split(';')[0]; cookie = c.endsWith('=') ? '' : c; }
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, json };
  };
};
const admin = client(); const alice = client(); const bob = client();
let P; let P2; let meera;
const url = (p, id = P.id) => `/api/patients/${id}${p}`;
const activeTexts = async (forModel = false, id = P.id) => (await engine.search(id, { limit: 200, forModel })).map((m) => m.text);

// A model that says whatever it is told to, and remembers what it was sent.
let sent = [];
const say = (memories) => { _setModelForTests(async (messages) => { sent.push(messages); return JSON.stringify({ memories }); }); };
const newEntry = async (text, tier = 1, id = P.id) => (await q("INSERT INTO entries (patient_id, ts, text, source, tier) VALUES ($1, now(), $2, 'typed', $3) RETURNING id", [id, text, tier])).rows[0].id;

test('setup: patients, a caregiver, a known contact and a profile', async () => {
  resetRateLimits();
  await admin('POST', '/api/auth/login', { email: 'admin@memora.test', password: 'correct horse battery' });
  P = (await admin('POST', '/api/admin/patients', { name: 'Lakshmi Devi' })).json;
  P2 = (await admin('POST', '/api/admin/patients', { name: 'Other Patient' })).json;
  await alice('POST', '/api/auth/signup', { name: 'Alice', email: 'alice@x.test', password: 'alice long password' });
  const code = (await admin('POST', `/api/admin/patients/${P.id}/codes`, {})).json.code;
  await alice('POST', '/api/auth/connect', { code });
  await bob('POST', '/api/auth/signup', { name: 'Bob', email: 'bob@x.test', password: 'bob long password!' });
  meera = (await admin('POST', url('/contacts'), { name: 'Meera', relationship: 'Daughter' })).json;
  const prof = (await admin('GET', url('/profile'))).json.profile;
  assert.equal((await admin('PUT', url('/profile'), { ...prof, language: 'Kannada', communication: 'Short sentences and a calm voice', calming: ['quiet music'], likes: ['filter coffee'], background: 'A retired teacher' })).status, 200);
  assert.ok((await activeTexts()).some((t) => /quiet music/.test(t)), 'the profile became memories');
});

test('text helpers: similarity ignores filler words, and grounding checks a statement against its source', () => {
  assert.ok(jaccard(tokens('Likes filter coffee'), tokens('She loves filter coffee')) >= 0.99);
  assert.ok(jaccard(tokens('Likes tea'), tokens('Dislikes tea')) >= 0.99, 'opposites share their object');
  assert.ok(jaccard(tokens('The patient likes filter coffee.'), tokens('Likes filter coffee')) >= 0.99, 'the words "the patient" do not hide a duplicate');
  assert.equal(grounded('Had tea with Meera', 'We had tea with Meera in the garden'), 1);
  assert.ok(grounded('Loves swimming in the sea', 'We had tea in the garden') < 0.5);
});

test('extraction masks names going out, restores them coming back, and drops statements the text never said', async () => {
  sent = [];
  say([
    { text: 'PERSON_1 visited on Sunday and they had tea', kind: 'event', predicate: 'event', about: 'PERSON_1' },
    { text: 'Loves swimming in the sea', kind: 'preference', predicate: 'likes', about: 'patient' },
    { text: 'x', kind: 'fact', predicate: 'event', about: 'patient' },
    { text: 'Likes marigolds', kind: 'nonsense', predicate: 'invented', about: 'patient' },
  ]);
  const model = async (m) => { sent.push(m); return JSON.stringify({ memories: [
    { text: 'PERSON_1 visited on Sunday and they had tea', kind: 'event', predicate: 'event', about: 'PERSON_1' },
    { text: 'Loves swimming in the sea', kind: 'preference', predicate: 'likes', about: 'patient' },
    { text: 'Likes marigolds', kind: 'nonsense', predicate: 'invented', about: 'patient' },
  ] }); };
  const text = 'Meera visited on Sunday and we had tea. She likes marigolds.';
  const out = await extractCandidates(text, { callModel: model, contacts: [{ id: meera.id, name: 'Meera' }], patientName: 'Lakshmi Devi' });
  assert.ok(!JSON.stringify(sent).includes('Meera'), 'the name never leaves');
  assert.ok(JSON.stringify(sent[0]).includes('PERSON_1'));
  assert.equal(out.length, 2, 'the made-up statement is dropped');
  assert.equal(out[0].text, 'Meera visited on Sunday and they had tea', 'the name is restored');
  assert.equal(out[0].subjectType, 'contact');
  assert.equal(out[0].subjectId, meera.id);
  assert.equal(out[1].kind, 'fact', 'an unknown kind falls back to fact');
  assert.equal(out[1].predicate, 'event', 'an unknown predicate falls back to event');
});

test('what a patient says waits for a caregiver; confirming it makes it a memory, rejecting it keeps it from coming back', async () => {
  say([{ text: 'Meera visited on Sunday and they had tea', kind: 'event', predicate: 'event', about: 'PERSON_1' }, { text: 'Likes filter coffee', kind: 'preference', predicate: 'likes', about: 'patient' }]);
  const id = await newEntry('Meera visited on Sunday and we had tea. I like filter coffee.');
  const out = await engine.ingestEntry(id, { speaker: 'patient' });
  assert.equal(out.candidates, 1, 'the new fact is a candidate');
  assert.equal(out.duplicates, 1, 'a fact we already hold adds nothing when the patient repeats it');
  assert.ok(!(await activeTexts()).some((t) => /visited on Sunday/.test(t)), 'a candidate is not a memory yet');
  assert.ok(!(await engine.search(P.id, { query: 'Meera Sunday', forModel: true })).length, 'and cannot be found by a model-facing search');

  const cand = (await engine.candidates(P.id))[0];
  assert.equal(cand.speaker, 'patient');
  assert.ok(Number(cand.confidence) < 0.5);
  assert.deepEqual(cand.sources.map((s) => s.table), ['entries']);

  const done = await engine.confirm(cand.id, 'Alice');
  assert.equal(done.status, 'active');
  assert.ok(done.confidence >= 0.9, 'a person confirming raises the trust');
  assert.ok((await activeTexts()).some((t) => /visited on Sunday/.test(t)));
  await assert.rejects(() => engine.confirm(cand.id, 'Alice'), /not_candidate/);

  // the other path: a statement a person rejects is not proposed again
  say([{ text: 'Is afraid of dogs', kind: 'fact', predicate: 'trigger', about: 'patient' }]);
  const id2 = await newEntry('She said she is afraid of dogs.');
  await engine.ingestEntry(id2, { speaker: 'patient' });
  const c2 = (await engine.candidates(P.id)).find((c) => /dogs/.test(c.text));
  await engine.reject(c2.id, 'Alice');
  assert.ok(!(await engine.candidates(P.id)).some((c) => /dogs/.test(c.text)));
  const again = await engine.ingestEntry(await newEntry('She said she is afraid of dogs.'), { speaker: 'patient' });
  assert.equal(again.candidates, 0, 'rejected before, so not proposed again');
  assert.equal(again.duplicates, 1);
});

test('a caregiver\'s note is added straight away, mentioning it again strengthens it, and a conflict waits for review', async () => {
  say([{ text: 'Enjoys watching the birds in the garden', kind: 'preference', predicate: 'likes', about: 'patient' }]);
  let out = await engine.ingestEntry(await newEntry('Enjoys watching the birds in the garden every morning.'), { speaker: 'caregiver', actor: 'Alice' });
  assert.equal(out.added, 1);
  const mem = (await engine.search(P.id, { query: 'birds' }))[0];
  assert.equal(mem.status, 'active');
  assert.equal(Number(mem.confidence), 0.75);

  out = await engine.ingestEntry(await newEntry('She enjoys watching the birds in the garden.'), { speaker: 'caregiver', actor: 'Alice' });
  assert.equal(out.reinforced, 1);
  assert.equal(out.added, 0);
  const after = (await engine.search(P.id, { query: 'birds' }))[0];
  assert.ok(Number(after.confidence) > 0.75, 'trust rose');
  assert.equal(after.sources.filter((s) => s.table === 'entries').length, 2, 'and it now has two sources');
  assert.ok((await engine.history(mem.id)).events.some((e) => e.action === 'reinforced'));

  // opposite of something we hold: never overwritten silently
  say([{ text: 'Dislikes filter coffee', kind: 'preference', predicate: 'dislikes', about: 'patient' }]);
  out = await engine.ingestEntry(await newEntry('Dislikes filter coffee, said Alice.'), { speaker: 'caregiver', actor: 'Alice' });
  assert.equal(out.candidates, 1);
  assert.equal(out.items[0].action, 'conflict');
  const conflict = (await engine.candidates(P.id)).find((c) => /Dislikes filter coffee/.test(c.text));
  assert.match(conflict.review_note, /conflicts with #\d+/);
  assert.match(conflict.conflict_text, /filter coffee/i, 'the reviewer sees what it conflicts with');
  assert.ok((await activeTexts()).some((t) => /^Likes filter coffee/.test(t)), 'the old memory is untouched');
});

test('the privacy tier of the note carries over: a Tier 0 note never reaches a model-facing search', async () => {
  say([{ text: 'Keeps a private diary under the mattress', kind: 'fact', predicate: 'habit', about: 'patient' }]);
  await engine.ingestEntry(await newEntry('Keeps a private diary under the mattress.', 0), { speaker: 'caregiver', actor: 'Alice' });
  const m = (await engine.search(P.id, { query: 'mattress' }))[0];
  assert.equal(m.tier, 0);
  assert.equal((await engine.search(P.id, { query: 'mattress', forModel: true })).length, 0);
  assert.equal((await engine.context(P.id, { query: 'mattress diary', forModel: true })).memories.length, 0);
  assert.equal((await engine.context(P.id, { query: 'mattress diary', forModel: false })).memories.length, 1, 'people can still see it');
});

test('with no AI service the diary still saves and nothing is read from it', async () => {
  _setModelForTests(null);
  const out = await engine.ingestEntry(await newEntry('A note nobody reads yet.'), { speaker: 'caregiver' });
  assert.equal(out.skipped, 'ai_off');
  _setModelForTests(async () => 'this is not json');
  assert.equal((await engine.ingestEntry(await newEntry('Another note.'), { speaker: 'caregiver' })).skipped, 'unreadable');
  _setModelForTests(async () => { throw new Error('LLM_ERROR 500'); });
  assert.equal((await engine.ingestEntry(await newEntry('One more note.'), { speaker: 'caregiver' })).skipped, 'reader_failed');
});

test('the ranking adapts: recent beats old, helpful beats unhelpful, and the reasons are given in words', () => {
  const now = Date.now();
  const row = (o) => ({ text: 'Walked in the garden', kind: 'event', confidence: 0.9, valid_from: new Date(now - 1 * 864e5).toISOString(), use_count: 0, score: 1, ...o });
  const ctx = { maxRank: 1, words: ['garden'], now };
  const fresh = adaptiveScore(row({}), ctx);
  const old = adaptiveScore(row({ valid_from: new Date(now - 90 * 864e5).toISOString() }), ctx);
  assert.ok(fresh.score > old.score * 3, 'an old event fades');
  const fact = adaptiveScore(row({ kind: 'preference', valid_from: new Date(now - 900 * 864e5).toISOString() }), ctx);
  assert.ok(fact.score >= fresh.score * 0.99, 'a preference does not fade');
  const good = adaptiveScore(row({ kind: 'fact' }), { ...ctx, fb: { helpful: 3 } });
  const bad = adaptiveScore(row({ kind: 'fact' }), { ...ctx, fb: { unhelpful: 2 } });
  const plain = adaptiveScore(row({ kind: 'fact' }), ctx);
  assert.ok(good.score > plain.score && plain.score > bad.score);
  assert.ok(good.why.some((w) => /helpful 3 times/.test(w)));
  assert.ok(bad.why.some((w) => /unhelpful 2 times/.test(w)));
  assert.ok(old.why.some((w) => /days old, fades/.test(w)));
  const used = adaptiveScore(row({ kind: 'fact', use_count: 4 }), ctx);
  assert.ok(used.score > plain.score && used.why.includes('used 4 times'));
  assert.ok(adaptiveScore(row({ kind: 'fact', confidence: 0.4 }), ctx).why.includes('low trust'));
});

test('context: limited, within a budget, always carries how to talk with them, and shows why each memory was chosen', async () => {
  for (const t of ['Likes walking in the garden after breakfast', 'Likes the garden at dusk', 'Watered the garden roses today']) {
    await engine.add({ patientId: P.id, kind: t.startsWith('Watered') ? 'event' : 'preference', predicate: t.startsWith('Watered') ? 'event' : 'likes', text: t, tier: 1, reason: 'test' }, 'Test');
  }
  const ctx = await engine.context(P.id, { query: 'garden', limit: 2 });
  assert.equal(ctx.memories.length, 2);
  assert.ok(ctx.dropped >= 1);
  assert.ok(ctx.memories.every((m) => m.score > 0 && m.why.some((w) => w.startsWith('matches garden'))));
  assert.ok(ctx.memories[0].score >= ctx.memories[1].score);
  assert.ok(ctx.essentials.some((m) => /calm voice/.test(m.text)), 'the way to talk with them is always included');
  assert.ok(ctx.essentials.every((m) => m.tier >= 1), 'and never a Tier 0 memory for a model');
  assert.ok(!ctx.memories.some((m) => ctx.essentials.some((e) => e.id === m.id)), 'nothing twice');
  const tight = await engine.context(P.id, { query: 'garden', limit: 8, budgetChars: 30 });
  assert.equal(tight.memories.length, 1, 'a tight budget keeps the best one');
  assert.equal((await engine.context(P.id, { query: 'zebra quantum' })).matched, 0, 'no match is honest, not a guess');
});

test('feedback: helpful lifts a memory, wrong removes it for good, confirmed raises trust; only on active memories', async () => {
  const a = await engine.add({ patientId: P.id, kind: 'preference', predicate: 'likes', text: 'Likes jasmine tea in the evening', tier: 1, reason: 'test' }, 'Test');
  const b = await engine.add({ patientId: P.id, kind: 'preference', predicate: 'likes', text: 'Likes jasmine flowers in the evening', tier: 1, reason: 'test' }, 'Test');
  const before = (await engine.context(P.id, { query: 'jasmine evening' })).memories;
  const idOf = (list, id) => list.find((m) => m.id === String(id) || m.id === id);
  const scoreBefore = idOf(before, a.id).score;
  await engine.feedback(a.id, 'helpful', 'Alice'); await engine.feedback(a.id, 'helpful', 'Alice');
  await engine.feedback(b.id, 'unhelpful', 'Alice');
  const after = (await engine.context(P.id, { query: 'jasmine evening' })).memories;
  assert.ok(idOf(after, a.id).score > scoreBefore);
  assert.equal(after[0].id, a.id, 'the helpful one now leads');
  assert.ok(idOf(after, b.id).why.some((w) => /unhelpful/.test(w)));

  await engine.feedback(b.id, 'confirmed', 'Alice');
  assert.ok(Number((await engine.search(P.id, { query: 'jasmine flowers' }))[0].confidence) >= 0.95);

  await engine.feedback(a.id, 'wrong', 'Alice', 'not true any more');
  assert.ok(!(await activeTexts()).some((t) => /jasmine tea/.test(t)), 'wrong takes it out of use');
  await assert.rejects(() => engine.feedback(a.id, 'helpful', 'Alice'), /not_active/);
  assert.ok((await engine.history(a.id)).events.some((e) => e.action === 'feedback_wrong'));
  assert.ok(!JSON.stringify((await engine.history(a.id)).events).includes('not true any more'), 'a feedback note never goes into the event trail');
});

test('the answer path draws on the memory engine, cites memories, learns from use, and keeps Tier 0 out', async () => {
  await engine.add({ patientId: P.id, kind: 'routine', predicate: 'habit', text: 'Has tea on the veranda at four every afternoon', tier: 1, reason: 'test' }, 'Test');
  const mem = (await engine.search(P.id, { query: 'veranda' }))[0];
  let seen;
  const model = async (messages) => { seen = messages; return `She has tea on the veranda at four. [M${mem.id}]`; };
  const out = await answerQuestion({ patientId: P.id, question: 'Where does she have tea in the afternoon?' }, { callModel: model });
  assert.match(out.answer, /veranda/);
  assert.deepEqual(out.citations, [`M${mem.id}`]);
  assert.deepEqual(out.used.memories, [Number(mem.id)]);
  assert.ok(seen[1].content.includes(`[M${mem.id}]`));
  assert.ok(!seen[1].content.includes('private diary'), 'Tier 0 is never in the context');
  assert.ok(!seen[1].content.includes('Meera') && !seen[1].content.includes('Lakshmi'), 'names are masked');
  assert.equal((await engine.search(P.id, { query: 'veranda' }))[0].use_count, 1, 'a cited memory is marked as used');

  // no citation, no claim; a citation to something that was not shown, no claim
  assert.equal((await answerQuestion({ patientId: P.id, question: 'Where does she have tea?' }, { callModel: async () => 'On the veranda.' })).answer, "I don't know.");
  assert.equal((await answerQuestion({ patientId: P.id, question: 'Where does she have tea?' }, { callModel: async () => 'On the roof. [M999999]' })).answer, "I don't know.");
  assert.equal((await engine.search(P.id, { query: 'veranda' }))[0].use_count, 1, 'a rejected answer does not count as use');
  // nothing relevant at all
  assert.equal((await answerQuestion({ patientId: P.id, question: 'zebra quantum physics' }, { callModel: model })).reason, 'no_match');
  // a dry run sends nothing
  const dry = await answerQuestion({ patientId: P.id, question: 'tea veranda', dryRun: true }, { callModel: model });
  assert.equal(dry.receipt.dry_run, true);
  assert.equal(dry.answer, null);
});

test('routes: review, feedback and context, with the right people allowed', async () => {
  say([{ text: 'Likes listening to the radio in the kitchen', kind: 'preference', predicate: 'likes', about: 'patient' }]);
  resetRateLimits();
  // the ingest route: a patient's words wait, a caregiver's are added
  let r = await alice('POST', url('/memories/ingest'), { text: 'I like listening to the radio in the kitchen', speaker: 'patient' });
  assert.equal(r.status, 201);
  assert.equal(r.json.candidates, 1);
  assert.equal((await bob('POST', url('/memories/ingest'), { text: 'x', speaker: 'patient' })).status, 403);
  assert.equal((await alice('POST', url('/memories/ingest'), { text: '   ' })).status, 400);

  const list = await alice('GET', url('/memories/candidates'));
  assert.equal(list.status, 200);
  const cand = list.json.find((c) => /radio/.test(c.text));
  assert.ok(cand);
  assert.equal((await bob('GET', url('/memories/candidates'))).status, 403);
  assert.equal((await bob('POST', `/api/memories/${cand.id}/confirm`)).status, 403, 'a stranger cannot review');
  assert.equal((await alice('POST', `/api/memories/${cand.id}/confirm`)).status, 200);
  assert.equal((await alice('POST', `/api/memories/${cand.id}/confirm`)).status, 409);

  assert.equal((await alice('POST', `/api/memories/${cand.id}/feedback`, { signal: 'helpful' })).status, 200);
  assert.equal((await alice('POST', `/api/memories/${cand.id}/feedback`, { signal: 'bogus' })).status, 400);

  // the context preview is for the team: it can show Tier 0, so carers do not get it
  r = await admin('GET', url('/memory-context?q=radio%20kitchen'));
  assert.equal(r.status, 200);
  assert.ok(r.json.memories[0].why.length && r.json.memories[0].score > 0);
  assert.equal((await alice('GET', url('/memory-context?q=radio'))).status, 403);
  assert.ok((await admin('GET', url('/memory-context?q=mattress&for=people'))).json.memories.some((m) => /mattress/.test(m.text)));
  assert.equal((await admin('GET', url('/memory-context?q=mattress'))).json.memories.length, 0);
});

test('a voice entry saved through the diary is read in the background and its candidates wait for review', async () => {
  say([{ text: 'Wants to visit the temple on Friday', kind: 'event', predicate: 'plan', about: 'patient' }]);
  const r = await alice('POST', '/api/entries', { patientId: P.id, text: 'I want to visit the temple on Friday', source: 'voice' });
  assert.equal(r.status, 201);
  let found;
  for (let i = 0; i < 40 && !found; i++) { await new Promise((ok) => setTimeout(ok, 50)); found = (await engine.candidates(P.id)).find((c) => /temple/.test(c.text)); }
  assert.ok(found, 'the voice entry became a candidate');
  assert.equal(found.speaker, 'patient');
  const feed = (await admin('GET', '/api/admin/showcase/activity')).json.map((e) => e.text).join(' | ');
  assert.match(feed, /Diary entry read: 1 waiting for review/);
  _setModelForTests();
});

test('the vault graph: every kind of note, the links between them, review flags, and team only', async () => {
  const entryId = await newEntry('Meera brought flowers from the market today.');
  await q('INSERT INTO entry_contacts (entry_id, contact_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [entryId, meera.id]);
  await engine.add({ patientId: P.id, kind: 'relationship', predicate: 'relationship', text: 'Meera is her daughter and visits on Sundays', tier: 1, reason: 'test', subjectType: 'contact', subjectId: meera.id }, 'Test');

  const r = await admin('GET', url('/graph'));
  assert.equal(r.status, 200);
  const { nodes, edges, counts } = r.json;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  assert.equal(byId.get(`patient:${P.id}`).type, 'patient');
  assert.equal(byId.get(`patient:${P.id}`).label, 'Lakshmi Devi');
  for (const t of ['patient', 'file', 'contact', 'folder', 'entry', 'memory']) assert.ok(counts[t] > 0, `has ${t} nodes`);
  assert.ok(edges.every((e) => byId.has(e.source) && byId.has(e.target)), 'every link joins two nodes that exist');
  assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length, 'no node twice');

  // links that carry meaning
  const has = (a, b, type) => edges.some((e) => e.source === a && e.target === b && (!type || e.type === type));
  assert.ok(has(`patient:${P.id}`, `file:${P.id}`, 'has'), 'the patient has a file');
  assert.ok(has(`file:${P.id}`, `contact:${meera.id}`, 'holds'), 'people are held in the patient file');
  assert.ok(has(`entry:${entryId}`, `contact:${meera.id}`, 'mentions'), 'a diary entry links to the person it mentions');
  const daughter = nodes.find((n) => n.type === 'memory' && /her daughter/.test(n.text));
  assert.ok(has(daughter.id, `contact:${meera.id}`, 'about'), 'a memory links to the person it is about');
  // raw patient file data is data, not a memory: it sits under the file as a field
  assert.ok(!nodes.some((n) => n.type === 'memory' && /quiet music/.test(n.text)), 'profile data is not shown as a memory');
  const field = nodes.find((n) => n.type === 'field' && /quiet music/.test(n.text));
  assert.ok(field && field.layer === 'record', 'profile data becomes a field of the patient file');
  assert.ok(has(`file:${P.id}`, field.id, 'holds'));
  assert.ok(nodes.filter((n) => n.type === 'memory').every((n) => n.layer === 'memory'));
  assert.ok(r.json.layers.record > 0 && r.json.layers.memory > 0);
  const fromEntry = nodes.find((n) => n.type === 'memory' && /veranda|birds|temple|radio/.test(n.text) && edges.some((e) => e.source === n.id && e.type === 'from' && e.target.startsWith('entry:')));
  assert.ok(fromEntry, 'a memory read from a diary entry links to that entry');

  // the privacy tier is shown, and Tier 0 words are visible to the team here
  assert.ok(nodes.some((n) => n.type === 'memory' && n.tier === 0));
  // statements waiting for review are flagged, and what they conflict with is not spelled out in the node
  const waiting = nodes.filter((n) => n.status === 'candidate');
  assert.ok(waiting.length > 0 && r.json.review === waiting.length);
  assert.ok(waiting.every((n) => !/#\d+/.test(n.meta.note || '')), 'a review note carries no memory numbers');

  // team only
  assert.equal((await alice('GET', url('/graph'))).status, 403);
  assert.equal((await bob('GET', url('/graph'))).status, 403);
  assert.equal((await admin('GET', url('/graph', P2.id))).status, 200);
  assert.equal((await admin('GET', '/api/patients/99999/graph')).status, 404);
});

test('the family web is built from the records, grows with new ones, and is team and patient only', async () => {
  const before = (await admin('GET', url('/family-web'))).json;
  assert.ok(before.people.some((p) => p.relation === 'Patient'));
  assert.ok(before.people.some((p) => p.contactId === meera.id), 'a contact is a person in the web');
  const c = (await q("INSERT INTO contacts (patient_id, name, relationship, mention) VALUES ($1,'Zubin','Neighbour','Waters the plants') RETURNING id", [P.id])).rows[0];
  const after = (await admin('GET', url('/family-web'))).json;
  assert.equal(after.people.length, before.people.length + 1, 'a new contact appears with no other step');
  assert.deepEqual(after.people.find((p) => p.contactId === c.id).facts, [], 'contact notes stay in the patient file, not the family web');
  assert.equal((await alice('GET', url('/family-web'))).status, 403);
  assert.equal((await admin('GET', '/api/patients/99999/family-web')).status, 404);
});

test('onboarding close family and carers become people with a circle and a designation, and follow the answers', async () => {
  const put = (answers) => admin('PUT', url('/intake'), { answers });
  const r1 = await put({
    'family.close': [{ name: 'Ishaan', relation: "Meera's son", consent: true }, { name: 'Nandini', relation: 'Sister', consent: false }, { name: '', relation: 'nobody' }],
    'family.carers': [{ name: 'Joseph', designation: 'Home nurse, mornings', consent: false }],
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.answers['family.close'].length, 2, 'a row with no name is dropped');
  const rows = (await q('SELECT name, relationship, designation, circle, source, consent_noted FROM contacts WHERE patient_id=$1 ORDER BY name', [P.id])).rows;
  const by = (n) => rows.find((x) => x.name === n);
  assert.deepEqual([by('Ishaan').circle, by('Ishaan').relationship, by('Ishaan').consent_noted, by('Ishaan').source], ['close', "Meera's son", true, 'onboarding']);
  assert.deepEqual([by('Joseph').circle, by('Joseph').designation, by('Joseph').relationship], ['carer', 'Home nurse, mornings', 'Home nurse, mornings']);
  assert.equal(by('Meera').source, 'manual', 'a person added by hand is untouched');

  // the family web places them, and shows the designation
  const web = (await admin('GET', url('/family-web'))).json;
  const ish = web.people.find((p) => p.label === 'Ishaan'); const joe = web.people.find((p) => p.label === 'Joseph');
  assert.equal(ish.circle, 'close'); assert.equal(ish.gen, 2, "Meera's son is a grandchild");
  assert.equal(joe.designation, 'Home nurse, mornings'); assert.equal(joe.group, 'care');

  // removed from the answers: removed from the file, but only what onboarding added
  await put({ 'family.close': [{ name: 'Ishaan', relation: "Meera's son", consent: true }], 'family.carers': null });
  const left = (await q('SELECT name FROM contacts WHERE patient_id=$1', [P.id])).rows.map((x) => x.name);
  assert.ok(left.includes('Ishaan') && left.includes('Meera') && !left.includes('Joseph') && !left.includes('Nandini'));
});

test('deleting a patient needs their code, removes everything about them, and leaves other patients alone', async () => {
  const v = (await admin('POST', '/api/admin/patients', { name: 'To Delete' })).json;
  await q("INSERT INTO contacts (patient_id, name) VALUES ($1,'Someone')", [v.id]);
  await newEntry('A note that will go.', 1, v.id);
  assert.equal((await admin('POST', `/api/admin/patients/${v.id}/delete`, { confirm: 'MP-WRONG' })).status, 400);
  assert.equal((await alice('POST', `/api/admin/patients/${v.id}/delete`, { confirm: v.patient_code })).status, 403);
  assert.equal((await admin('POST', `/api/admin/patients/${v.id}/delete`, { confirm: v.patient_code })).status, 204);
  for (const t of ['contacts', 'entries', 'patient_profiles']) assert.equal((await q(`SELECT COUNT(*)::int AS n FROM ${t} WHERE patient_id=$1`, [v.id])).rows[0].n, 0, t);
  assert.equal((await admin('GET', url('/family-web'))).status, 200, 'another patient is untouched');
});

test('voice diary: needs the key and the patient agreeing, answers a question, writes a statement in the diary, patient only for their own record', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  const heard = []; const said = [];
  _setVoiceForTests({ transcribe: async () => 'unused', speak: async (t) => { said.push(t); return Buffer.from('mp3'); } });
  const turn = (client, body, id = P.id) => client('POST', url('/voice/turn', id), body);

  delete process.env.ELEVENLABS_API_KEY;
  assert.equal((await turn(admin, { audio: 'data:audio/webm;base64,AAAA' })).status, 503, 'no key, no voice (the team can still type to run a demo)');
  process.env.ELEVENLABS_API_KEY = 'test-key';
  assert.equal((await admin('GET', url('/voice/status'))).json.available, true);
  assert.equal((await turn(admin, { text: 'hello' })).status, 403, 'the patient has not agreed yet');
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  assert.equal((await admin('GET', url('/voice/status'))).json.consent, true);

  // a statement goes in the diary as the patient's own voice
  const note = await turn(admin, { text: 'Meera brought me flowers today.' });
  assert.equal(note.status, 200); assert.equal(note.json.kind, 'note');
  assert.match(note.json.audio, /^data:audio\/mpeg;base64,/);
  const e = (await q("SELECT source, tier FROM entries WHERE patient_id=$1 AND text LIKE 'Meera brought me flowers%'", [P.id])).rows[0];
  assert.deepEqual([e.source, e.tier], ['voice', 1]);

  // a question is answered, spoken without citation tags, and an unknown one is said gently
  const ask = await turn(admin, { text: 'Who is Meera?' });
  assert.equal(ask.json.kind, 'question'); assert.ok(!/\[[ME]\d+\]/.test(ask.json.reply));
  assert.ok(said.length >= 2, 'the reply was spoken');
  assert.equal((await turn(admin, { text: '' })).json.kind, 'unclear');

  // audio goes through the speech-to-text step
  _setVoiceForTests({ transcribe: async (buf, mime) => { heard.push([buf.length, mime]); return 'What do I like?'; }, speak: async () => Buffer.from('mp3') });
  const spoken = await turn(admin, { audio: `data:audio/webm;codecs=opus;base64,${Buffer.from('fake audio').toString('base64')}` });
  assert.equal(spoken.json.heard, 'What do I like?'); assert.deepEqual(heard[0], [10, 'audio/webm']);
  assert.equal((await turn(admin, { audio: 'not audio' })).status, 400);
  assert.equal((await alice('POST', url('/voice/turn'), { text: 'hi' })).status, 403, 'a caregiver has no voice diary');

  // every turn leaves a receipt saying what was sent
  assert.ok((await q("SELECT COUNT(*)::int AS n FROM receipts WHERE patient_id=$1 AND question='Voice diary turn'", [P.id])).rows[0].n >= 3);
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('always supportive: a passed-away person is never denied, corrections are scrubbed, the caregiver is told, and the family feeds the answers', async () => {
  const { findMismatch, scrub, comfortReply, passedPeople, RULES } = await import('../src/supportive.js');
  const { _setVoiceForTests } = await import('../src/voice.js');
  const gone = [{ id: 1, name: 'Raghav Rao', relationship: 'Husband, late' }, { id: 2, name: 'Meera', relationship: 'Daughter' }];
  const passed = await passedPeople(gone);
  assert.deepEqual(passed.map((c) => c.name), ['Raghav Rao']);
  assert.equal(findMismatch('When is Raghav coming home?', passed).first, 'Raghav');
  assert.equal(findMismatch('Where is Raghav today', passed).kind, 'passed');
  assert.equal(findMismatch('I miss Raghav', passed), null, 'remembering is not a mismatch');
  assert.equal(findMismatch('Meera is coming today', passed), null, 'someone who is alive is not a mismatch');
  assert.ok(!/passed|died|dead|no longer|actually|wrong/i.test(comfortReply({ kind: 'passed', first: 'Raghav' })), 'the comfort never states the loss');
  assert.match(RULES, /Never correct/);
  for (const bad of ['Actually, he passed away in 2019.', 'No, that is not true.', 'You already told me that.', 'He died last year.', 'That is not correct.', 'You have forgotten.', 'It is the dementia.']) assert.equal(scrub(bad).ok, false, bad);
  for (const good of ['Meera visits on Sundays and brings flowers.', 'Let us have some tea together.', 'That sounds lovely. Tell me more.']) assert.equal(scrub(good).ok, true, good);

  // on the voice route: Raghav has passed away in the records
  _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  await q("INSERT INTO contacts (patient_id, name, relationship) VALUES ($1,'Raghav Rao','Husband, late')", [P.id]);
  const entriesBefore = (await q('SELECT COUNT(*)::int AS n FROM entries WHERE patient_id=$1', [P.id])).rows[0].n;
  const out = (await admin('POST', url('/voice/turn'), { text: 'When is Raghav coming home today?' })).json;
  assert.equal(out.kind, 'comfort');
  assert.ok(!/passed|died|dead|no longer|actually|wrong|not true/i.test(out.reply), out.reply);
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM entries WHERE patient_id=$1', [P.id])).rows[0].n, entriesBefore, 'a mistaken belief is not written down as a fact');
  const note = (await q("SELECT text, logged_by FROM care_logs WHERE patient_id=$1 AND logged_by='Voice diary' ORDER BY id DESC LIMIT 1", [P.id])).rows[0];
  assert.match(note.text, /Raghav Rao/); assert.match(note.text, /not corrected/);
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;

  // the family web feeds the answer: a question about a person brings that person in as a cited chunk
  let sentMessages;
  const res = await answerQuestion({ patientId: P.id, question: 'Who is Meera?', supportive: true }, { callModel: async (m) => { sentMessages = m; const id = /\[P(\d+)\]/.exec(m[1].content)?.[1]; return `Meera is your daughter [P${id}].`; } });
  assert.match(sentMessages[1].content, /\[P\d+\]/, 'a person chunk is in the context');
  assert.ok(sentMessages[0].content.includes('Never correct'), 'the supportive rules are in the prompt');
  assert.ok(res.used.people.length === 1 && !/IDK|don't know/i.test(res.answer), 'a person citation is accepted');
});

test('the knowledge store builds itself, rebuilds only when sources change, links people and memories, and never holds Tier 0', async () => {
  const { ensureKnowledge, readKnowledge } = await import('../src/knowledge.js');
  const first = (await admin('GET', url('/knowledge'))).json;
  assert.equal(first.state.builds >= 1, true);
  const by = (k) => first.nodes.find((n) => n.key === k);
  assert.equal(by('patient').kind, 'patient');
  assert.ok(by(`person:${meera.id}`), 'a person from the people records');
  assert.ok(first.edges.some((e) => e.source === 'patient' && e.target === `person:${meera.id}` || e.target === 'patient' && e.source === `person:${meera.id}`), 'the patient is linked to the person');
  assert.ok(first.nodes.some((n) => n.kind === 'place' || n.kind === 'theme' || n.kind === 'medicine'), 'the patient file fills places, themes or medicines');
  assert.ok(first.edges.every((e) => first.nodes.some((n) => n.key === e.source) && first.nodes.some((n) => n.key === e.target)), 'every link joins two nodes');

  // nothing changed: nothing rebuilt
  const again = await ensureKnowledge(P.id);
  assert.equal(again.rebuilt, false);

  // a new person and a new memory about them: the store grows by itself
  const c = (await q("INSERT INTO contacts (patient_id, name, relationship, designation, circle) VALUES ($1,'Kamala','Home carer','Day carer','carer') RETURNING id", [P.id])).rows[0];
  await engine.add({ patient: P.id, patientId: P.id, kind: 'relationship', predicate: 'relationship', text: 'Kamala comes at nine and makes the tea', tier: 1, reason: 'test', subjectType: 'contact', subjectId: c.id }, 'Test');
  const grown = (await admin('GET', url('/knowledge'))).json;
  assert.equal(grown.rebuilt, true);
  const person = grown.nodes.find((n) => n.key === `person:${c.id}`);
  assert.equal(person.attrs.designation, 'Day carer');
  const mem = grown.nodes.find((n) => n.kind === 'memory' && /Kamala comes/.test(n.label));
  assert.ok(mem && grown.edges.some((e) => e.source === mem.key && e.target === person.key && e.type === 'about'), 'a memory is linked to the person it is about');

  // Tier 0 never enters the store
  await engine.add({ patientId: P.id, kind: 'fact', predicate: 'secret', text: 'Private worry that must stay Tier Zero', tier: 0, reason: 'test' }, 'Test');
  const after = (await admin('GET', url('/knowledge'))).json;
  assert.ok(!after.nodes.some((n) => /Private worry/.test(n.label)), 'Tier 0 is not copied into the derived store');

  // access: team and the patient's own record only
  assert.equal((await alice('GET', url('/knowledge'))).status, 403);
  assert.equal((await admin('GET', '/api/patients/99999/knowledge')).status, 404);
  const copy = await readKnowledge(P.id); assert.equal(copy.nodes.length, after.nodes.length);
});

test('recall practice: Memora waits and encourages, nudges only after the team\'s waiting time, builds up gently, and praises a recall', async () => {
  const { nudgeText, isRecallAttempt, isHelpRequest } = await import('../src/recall.js');
  const { _setVoiceForTests } = await import('../src/voice.js');
  _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  const lakshmi = (await q("INSERT INTO contacts (patient_id, name, relationship, mention, circle) VALUES ($1,'Sushila Bai','Neighbour','Brings jasmine on Fridays','other') RETURNING id", [P.id])).rows[0];
  const turn = async (text) => (await admin('POST', url('/voice/turn'), { text })).json;
  const nudge = async () => admin('POST', url('/voice/nudge'));

  // pure pieces
  assert.equal(isRecallAttempt("I know her, what's her name?"), true);
  assert.equal(isRecallAttempt('The tea was lovely today'), false);
  assert.equal(isHelpRequest('Please give me a hint'), true);
  const c = { name: 'Sushila Bai', relationship: 'Neighbour', mention: 'Brings jasmine on Fridays', circle: 'other' };
  const lines = [1, 2, 3].map((l) => nudgeText(l, c));
  assert.ok(lines.every((t) => !/Sushila/.test(t)), 'the name is not given before the last level');
  assert.match(lines[2], /starts with S/); assert.match(lines[1], /jasmine/i); assert.match(nudgeText(4, c), /Sushila Bai/);

  // the team sets the rules
  assert.equal((await alice('PUT', url('/recall-settings'), { wait_seconds: 1 })).status, 403, 'only the team changes them');
  const set = (await admin('PUT', url('/recall-settings'), { wait_seconds: 20, max_levels: 4, daily_limit: 5 })).json;
  assert.deepEqual([set.wait_seconds, set.max_levels, set.daily_limit], [20, 4, 5]);
  assert.equal((await admin('PUT', url('/recall-settings'), { wait_seconds: 9999 })).json.wait_seconds, 120, 'out of range values are held to the limits');
  await admin('PUT', url('/recall-settings'), { wait_seconds: 20, max_levels: 4 });

  // trying to remember: encouraged, nothing given away
  const t1 = await turn('I know that lady who brings jasmine on Fridays, what is her name?');
  assert.equal(t1.kind, 'recall'); assert.equal(t1.recall.active, true); assert.equal(t1.recall.wait_seconds, 20);
  assert.ok(!/Sushila/.test(t1.reply));
  // too early: refused by the server, whatever the phone does
  const early = await nudge();
  assert.equal(early.status, 409); assert.ok(early.json.remaining > 0);

  // after the waiting time, one nudge at a time, a little stronger each time
  const wait = () => q("UPDATE recall_sessions SET started_at=now() - interval '60 seconds', touched_at=now() - interval '60 seconds', last_nudge_at=CASE WHEN last_nudge_at IS NULL THEN NULL ELSE now() - interval '60 seconds' END WHERE patient_id=$1 AND ended_at IS NULL", [P.id]);
  await wait();
  const n1 = (await nudge()).json; assert.equal(n1.kind, 'nudge'); assert.ok(!/Sushila/.test(n1.reply)); assert.equal(n1.recall.active, true);
  assert.equal((await nudge()).status, 409, 'the next nudge waits again');
  await wait(); const n2 = (await nudge()).json; assert.match(n2.reply, /jasmine/i);
  // asking for help is the patient's own choice: answered at once
  const asked = await turn('Please give me a hint');
  assert.equal(asked.kind, 'nudge'); assert.match(asked.reply, /starts with S/);
  // saying the name ends it with praise
  const done = await turn('Oh, it is Sushila!');
  assert.equal(done.kind, 'recalled'); assert.match(done.reply, /Well done/);
  assert.equal((await nudge()).status, 404, 'no attempt is open any more');
  const note = (await q("SELECT text FROM care_logs WHERE patient_id=$1 AND text LIKE 'Recall practice%' ORDER BY id DESC LIMIT 1", [P.id])).rows[0];
  assert.match(note.text, /remembered Sushila Bai with 3 nudges/);

  // switched off: no recall handling, no nudges
  await admin('PUT', url('/recall-settings'), { enabled: false });
  const off = await turn('I know her, what is her name?');
  assert.notEqual(off.kind, 'recall');
  await admin('PUT', url('/recall-settings'), { enabled: true });
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY; void lakshmi;
});

test('the live demo: one click makes a clean demo patient, and the scripted story plays through by typing, with a trace for the team', async () => {
  delete process.env.ELEVENLABS_API_KEY; // no speech service needed: the team can run the demo by typing
  const first = (await admin('POST', '/api/admin/demo/voice')).json;
  assert.match(first.patient_code, /^MP-/); assert.equal(first.pin, '246810');
  const again = (await admin('POST', '/api/admin/demo/voice')).json;
  assert.notEqual(again.id, first.id, 'resetting makes a fresh patient');
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM patients WHERE is_demo AND name=$1', ['Lakshmi Devi'])).rows[0].n, 1, 'only one demo patient at a time');
  assert.equal((await alice('POST', '/api/admin/demo/voice')).status, 403);

  const id = again.id; const say = async (text) => (await admin('POST', `/api/patients/${id}/voice/turn`, { text })).json;
  const status = (await admin('GET', `/api/patients/${id}/voice/status`)).json;
  assert.deepEqual([status.available, status.consent, status.team_text], [false, true, true]);
  const fam = (await admin('GET', `/api/patients/${id}/family-web`)).json;
  assert.ok(fam.people.find((p) => p.label === 'Aarav').gen === 2 && fam.people.find((p) => p.label === 'Sunita').designation === 'Morning carer, 8 to 2');

  // 1 a question, answered from what Memora knows (no model here, so it says so gently)  2 trying to remember  3 supportive
  const t1 = await say('I know that lady who brings jasmine on Fridays, what is her name?');
  assert.equal(t1.kind, 'recall'); assert.equal(t1.recall.wait_seconds, 6); assert.ok(t1.trace.some((x) => /Sushila Bai/.test(x)) && !/Sushila/.test(t1.reply));
  assert.equal((await admin('POST', `/api/patients/${id}/voice/nudge`)).status, 409, 'too soon, even for the team');
  const hint = await say('Please give me a hint'); assert.equal(hint.kind, 'nudge');
  const praise = await say('It is Sushila'); assert.equal(praise.kind, 'recalled'); assert.match(praise.reply, /Well done/);
  const comfort = await say('When is Raghav coming home today?'); assert.equal(comfort.kind, 'comfort');
  assert.ok(!/passed|died|dead|no longer/i.test(comfort.reply) && comfort.trace.some((x) => /caregiver/i.test(x)));
  const logs = (await q("SELECT text FROM care_logs WHERE patient_id=$1 AND logged_by='Voice diary' ORDER BY id", [id])).rows.map((r) => r.text);
  assert.ok(logs.some((t) => /remembered Sushila Bai/.test(t)) && logs.some((t) => /Raghav Rao/.test(t)));
  // a patient has no trace, and the key-less path is the team's only
  const pat = client(); resetRateLimits();
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: again.patient_code, pin: '246810' })).status, 200);
  assert.equal((await pat('POST', `/api/patients/${id}/voice/turn`, { text: 'hello' })).status, 503, 'a patient needs the speech service');
});

test('voice settings: the team and a caregiver change everything, the patient only the voice and pace; the chosen voice is the one used', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  const used = [];
  _setVoiceForTests({ transcribe: async () => 'x', speak: async (t, o) => { used.push(o); return Buffer.from('mp3'); } });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  const get = async (c = admin) => (await c('GET', url('/voice-settings'))).json;
  const first = await get();
  assert.equal(first.settings.voice_name, 'Sarah'); assert.equal(first.settings.custom, false); assert.ok(first.presets.length >= 5 && first.models.length === 3 && first.level === 'full');

  // the team changes everything; bad values are held to their limits or ignored
  const set = (await admin('PUT', url('/voice-settings'), { voice_id: 'XrExE9yKIg1WjnnlVkGX', speed: 5, stability: 0.9, similarity: 0.5, model_id: 'eleven_flash_v2_5' })).json;
  assert.deepEqual([set.voice_name, set.speed, set.stability, set.similarity, set.model_id, set.custom], ['Matilda', 1.2, 0.9, 0.5, 'eleven_flash_v2_5', true]);
  assert.equal((await admin('PUT', url('/voice-settings'), { voice_id: 'bad id!', model_id: 'nonsense' })).json.voice_id, 'XrExE9yKIg1WjnnlVkGX', 'an invalid voice or model is ignored');
  // a caregiver connected to this patient can change it too; one who is not cannot
  assert.equal((await alice('PUT', url('/voice-settings'), { speed: 0.8 })).json.speed, 0.8);
  assert.equal((await bob('PUT', url('/voice-settings'), { speed: 1 })).status, 403);

  // what is spoken uses the chosen voice and pace
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  await admin('POST', url('/voice/turn'), { text: 'The tea was lovely today.' });
  const o = used.at(-1); assert.deepEqual([o.voice_id, o.speed, o.model_id], ['XrExE9yKIg1WjnnlVkGX', 0.8, 'eleven_flash_v2_5']);

  // a preview speaks a fixed line with the settings given, and sends nothing about the patient
  const pv = await admin('POST', url('/voice-settings/preview'), { voice_id: 'pFZP5JQG7iQjIQuC4Bku', speed: 1 });
  assert.match(pv.json.audio, /^data:audio\/mpeg;base64,/); assert.equal(used.at(-1).voice_id, 'pFZP5JQG7iQjIQuC4Bku');

  // the patient: only the voice (from the short list) and the pace
  const pin = (await admin('POST', `/api/admin/patients/${P.id}/pin`, {})).json.pin; resetRateLimits();
  const pat = client(); assert.equal((await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin })).status, 200);
  const pg = (await pat('GET', url('/voice-settings'))).json; assert.equal(pg.level, 'patient'); assert.deepEqual(pg.models, []); assert.equal(pg.library, null);
  const ps = (await pat('PUT', url('/voice-settings'), { voice_id: 'Xb7hH8MSUJpSbSDYk0k2', speed: 0.85, stability: 0.1, model_id: 'eleven_turbo_v2_5', similarity: 0.1 })).json;
  assert.deepEqual([ps.voice_name, ps.speed, ps.stability, ps.model_id, ps.similarity], ['Alice', 0.85, 0.9, 'eleven_flash_v2_5', 0.5], 'stability, similarity and model stay as the team set them');
  assert.equal((await pat('PUT', url('/voice-settings'), { voice_id: 'abcdefghij123456' })).json.voice_id, 'Xb7hH8MSUJpSbSDYk0k2', 'a voice outside the short list is refused');
  assert.equal((await pat('DELETE', url('/voice-settings'))).status, 403);
  assert.equal((await pat('GET', url('/voice-settings', P2.id))).status, 403, 'only their own');

  assert.equal((await admin('DELETE', url('/voice-settings'))).status, 204);
  assert.equal((await get()).settings.voice_name, 'Sarah', 'reset goes back to the default');
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('the caregiver review queue: sources and an automatic check, fix the wording, an optional AI second opinion that only advises, a new person pointed out', async () => {
  const { _setCheckModelForTests } = await import('../src/routes/memory.js');
  say([{ text: 'The patient met a new person named Shakti today', kind: 'event', predicate: 'event', about: 'patient' }]);
  const ing = await alice('POST', url('/memories/ingest'), { text: 'Today I met a new person. His name is Shakti. He is my friend.', speaker: 'patient' });
  assert.equal(ing.status, 201);
  const list = (await alice('GET', url('/memories/candidates'))).json;
  const c = list.find((x) => /Shakti/.test(x.text));
  assert.ok(c, 'a caregiver sees it waiting');
  assert.equal(c.speaker, 'patient'); assert.match(c.source_text, /His name is Shakti/); assert.equal(c.source_kind, 'voice');
  assert.equal(c.check, 'supported'); assert.equal(c.new_person, 'Shakti', 'a name that is not in People yet is pointed out');

  // the AI second opinion is advice only, needs the service, masks names, and leaves a receipt
  assert.equal((await alice('POST', `/api/memories/${c.id}/ai-check`)).status, 503, 'not set up: no AI check');
  process.env.OPENROUTER_API_KEY = 'test-key'; delete process.env.PORTFOLIO_AI;
  let sent;
  _setCheckModelForTests(async (m) => { sent = m; return JSON.stringify({ verdict: 'supported', reason: 'The diary line says so.' }); });
  const ai = (await alice('POST', `/api/memories/${c.id}/ai-check`)).json;
  assert.equal(ai.verdict, 'supported'); assert.match(ai.reason, /diary line/);
  assert.match(sent[1].content, /Statement:/);
  assert.equal((await q("SELECT status FROM memories WHERE id=$1", [c.id])).rows[0].status, 'candidate', 'the AI never confirms anything');
  assert.ok((await q("SELECT COUNT(*)::int AS n FROM receipts WHERE patient_id=$1 AND question LIKE 'Second opinion%'", [P.id])).rows[0].n >= 1);
  _setCheckModelForTests(async () => 'not json'); assert.equal((await alice('POST', `/api/memories/${c.id}/ai-check`)).status, 422);
  _setCheckModelForTests(); process.env.OPENROUTER_API_KEY = ''; process.env.PORTFOLIO_AI = 'off';

  // a person confirms with their own wording
  const ok = await alice('POST', `/api/memories/${c.id}/confirm`, { text: 'The patient met a friend named Shakti today' });
  assert.equal(ok.status, 200);
  const row = (await q('SELECT status, text FROM memories WHERE id=$1', [c.id])).rows[0];
  assert.deepEqual([row.status, row.text], ['active', 'The patient met a friend named Shakti today']);
  assert.equal((await alice('POST', `/api/memories/${c.id}/confirm`, { text: 'Something else entirely' })).status >= 400, true, 'a confirmed memory cannot be reworded this way');
  assert.equal((await q('SELECT text FROM memories WHERE id=$1', [c.id])).rows[0].text, 'The patient met a friend named Shakti today');
  assert.equal((await bob('GET', url('/memories/candidates'))).status, 403, 'a caregiver who is not connected sees nothing');
});

test('live camera view: someone the patient knows comes into view and recall practice starts quietly; consent, references and the passed-away are respected', async () => {
  const { _setVisionModelForTests } = await import('../src/vision.js');
  const { encrypt } = await import('../src/crypto.js');
  process.env.PHOTO_ENC_KEY = 'ab'.repeat(32);
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true, 'consent.voice': true } });
  const person = (await q("INSERT INTO contacts (patient_id, name, relationship, mention, circle, consent_noted) VALUES ($1,'Lakshmana Rao','Neighbour','Plays chess in the park','other', TRUE) RETURNING id", [P.id])).rows[0];
  const late = (await q("INSERT INTO contacts (patient_id, name, relationship, circle, consent_noted) VALUES ($1,'Old Friend','Friend, late','other', TRUE) RETURNING id", [P.id])).rows[0];
  const enc = encrypt(Buffer.from('fake jpeg bytes'));
  await q("INSERT INTO photos (patient_id, contact_id, label, mime, iv, data) VALUES ($1,$2,'x','image/jpeg',$3,$4)", [P.id, person.id, enc.iv, enc.data]);
  const look = (c, body, id = P.id) => c('POST', url('/vision/seen', id), body);
  const frame = `data:image/jpeg;base64,${Buffer.from('frame').toString('base64')}`;
  await admin('PUT', url('/recall-settings'), { enabled: true, wait_seconds: 20, max_levels: 3 });
  await q('DELETE FROM recall_sessions WHERE patient_id=$1', [P.id]);

  // the team can pretend someone walked in (the demo); the camera path needs the AI service and reference photos
  const sim = (await look(admin, { simulate_contact_id: person.id })).json;
  assert.equal(sim.recognised, true); assert.equal(sim.recall.started, true); assert.equal(sim.recall.wait_seconds, 20); assert.equal(sim.simulated, true);
  assert.ok(sim.trace.some((t) => /Lakshmana Rao is in view: Memora says nothing/.test(t)));
  assert.equal((await look(admin, { simulate_contact_id: person.id })).json.recall.started, false, 'already waiting: nothing starts twice');
  assert.equal((await admin('POST', url('/voice/nudge'))).status, 409, 'the nudge still waits for the team-set time');
  // saying the name ends it with praise
  process.env.ELEVENLABS_API_KEY = 'test-key';
  const { _setVoiceForTests } = await import('../src/voice.js'); _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  const praise = (await admin('POST', url('/voice/turn'), { text: 'Oh it is Lakshmana!' })).json;
  assert.equal(praise.kind, 'recalled');
  assert.equal((await look(admin, { simulate_contact_id: person.id })).json.recall.started, false, 'seen a moment ago: not started again');
  assert.equal((await look(admin, { simulate_contact_id: late.id })).json.recall.active, false, 'a person who has passed away starts nothing');
  assert.equal((await alice('POST', url('/vision/seen'), { simulate_contact_id: person.id })).status, 403, 'only the signed-in patient or the team');

  // the camera path: only with the AI service, a frame, and a confident match with someone who agreed
  await q('DELETE FROM recall_sessions WHERE patient_id=$1', [P.id]);
  assert.equal((await look(admin, { frame })).status, 503, 'no AI service, no camera recognition');
  process.env.OPENROUTER_API_KEY = 'test-key'; delete process.env.PORTFOLIO_AI;
  assert.equal((await look(admin, { frame: 'not a frame' })).status, 400);
  let seen;
  _setVisionModelForTests(async (m) => { seen = m; return JSON.stringify({ match: person.id, confidence: 0.9 }); });
  const cam = (await look(admin, { frame })).json;
  assert.equal(cam.recognised, true); assert.equal(cam.recall.started, true);
  assert.ok(JSON.stringify(seen).includes(`Person ${person.id}`) && !JSON.stringify(seen).includes('Lakshmana'), 'the model sees numbers, never names');
  await q('DELETE FROM recall_sessions WHERE patient_id=$1', [P.id]);
  _setVisionModelForTests(async () => JSON.stringify({ match: person.id, confidence: 0.4 }));
  assert.equal((await look(admin, { frame })).json.recognised, false, 'a doubtful match is not used');
  _setVisionModelForTests(async () => JSON.stringify({ match: 999999, confidence: 0.99 }));
  assert.equal((await look(admin, { frame })).json.recognised, false, 'someone who is not enrolled is not used');
  assert.ok((await q("SELECT COUNT(*)::int AS n FROM receipts WHERE patient_id=$1 AND question LIKE 'Live camera view%'", [P.id])).rows[0].n >= 3, 'every look leaves a receipt');

  // no camera agreement: nothing
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': false } });
  assert.equal((await look(admin, { simulate_contact_id: person.id })).status, 403);
  _setVisionModelForTests(); _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY; process.env.OPENROUTER_API_KEY = ''; process.env.PORTFOLIO_AI = 'off';
});

test('the people web: a name noticed becomes one individual, later mentions build under them, and a person decides what stays', async () => {
  const { extractPeople } = await import('../src/acquaintances.js');
  // reading the wording: clear patterns only
  const a = extractPeople('Uh, Rohan has a girlfriend named Meghana.', new Set());
  assert.deepEqual([...a.people.keys()].sort(), ['meghana', 'rohan']); assert.deepEqual(a.links[0], ['rohan', 'meghana', 'girlfriend']);
  assert.equal(extractPeople('Meghana is an okay friend.').people.get('meghana').relation, 'okay friend');
  assert.equal(extractPeople('On Sunday I went to the Market with Meera.', new Set(['meera'])).people.size, 0, 'days, places and the family are not new people');

  const prefix = (await q('SELECT COUNT(*)::int AS n FROM acquaintances WHERE patient_id=$1', [P.id])).rows[0].n;
  const e1 = await newEntry('Today I met a new person. His name is Rohan. He is my friend.');
  const web1 = (await admin('GET', url('/acquaintances'))).json;
  const rohan = web1.people.find((p) => p.name === 'Rohan');
  assert.ok(rohan, 'noticed from the diary'); assert.equal(rohan.status, 'noticed'); assert.equal(rohan.mentions, 1);
  assert.ok(rohan.lines.some((l) => /His name is Rohan/.test(l.text)));
  assert.equal(web1.people.length >= prefix + 1, true);

  // later, in any wording, and in a memory: it builds under the same individual, and a new person joins them
  await newEntry('Rohan came for tea in the afternoon.');
  await newEntry('Uh, Rohan has a girlfriend named Meghana.');
  await engine.add({ patientId: P.id, kind: 'event', predicate: 'event', text: 'Rohan showed her photographs of his trip', tier: 1, reason: 'test' }, 'Test');
  const web2 = (await admin('GET', url('/acquaintances'))).json;
  const s2 = web2.people.find((p) => p.name === 'Rohan'); const m2 = web2.people.find((p) => p.name === 'Meghana');
  assert.equal(s2.id, rohan.id, 'the same individual, not a new one');
  assert.equal(s2.mentions, 4); assert.equal(s2.lines.length, 3); assert.ok(s2.memories.some((m) => /photographs/.test(m.text)));
  assert.ok(m2 && /girlfriend of Rohan/.test(m2.relation_hint));
  assert.ok(s2.connected.some((c) => c.name === 'Meghana' && c.type === 'girlfriend'));

  // the vault and the knowledge store hold the same individual, linked to their memories
  const g = (await admin('GET', url('/graph'))).json;
  const node = g.nodes.find((n) => n.id === `acq:${rohan.id}`);
  assert.ok(node && node.type === 'acquaintance');
  assert.ok(g.edges.some((e) => e.source === `patient:${P.id}` && e.target === node.id && e.type === 'met'));
  assert.ok(g.edges.some((e) => e.target === node.id && e.source.startsWith('entry:') && e.type === 'mentions'));
  assert.ok(g.edges.some((e) => e.target === node.id && e.source.startsWith('memory:') && e.type === 'about'));
  const kg = (await admin('GET', url('/knowledge'))).json;
  assert.ok(kg.nodes.some((n) => n.kind === 'acquaintance' && n.label === 'Rohan') && kg.edges.some((e) => e.source === `acq:${rohan.id}` || e.target === `acq:${rohan.id}`));

  // a person decides: confirm, add to People (team), dismiss for good
  assert.equal((await alice('POST', `/api/acquaintances/${rohan.id}/confirm`)).status, 200);
  assert.equal((await alice('POST', `/api/acquaintances/${rohan.id}/promote`)).status, 403, 'only the team adds to People');
  const promoted = (await admin('POST', `/api/acquaintances/${rohan.id}/promote`)).json;
  assert.ok(promoted.contact_id);
  const fam = (await admin('GET', url('/family-web'))).json; assert.ok(fam.people.some((p) => p.label === 'Rohan'), 'now also in the family web');
  assert.equal((await admin('GET', url('/acquaintances'))).json.people.find((p) => p.name === 'Rohan').contact_id, promoted.contact_id, 'and still in the people web');
  await admin('POST', `/api/acquaintances/${m2.id}/dismiss`);
  await newEntry('Meghana phoned in the evening.');
  assert.ok(!(await admin('GET', url('/acquaintances'))).json.people.some((p) => p.name === 'Meghana'), 'dismissed stays dismissed');
  assert.equal((await bob('GET', url('/acquaintances'))).status, 403);
});

test('safe zones: a caregiver sets one, leaving starts a grace period, the alert is raised only if they do not return, and coming back resolves it', async () => {
  await q('UPDATE patient_profiles SET consent_wearables=TRUE WHERE patient_id=$1', [P.id]);
  const zone = (await alice('POST', url('/places'), { label: 'Safe Home', lat: 12.9716, lon: 77.5946, radius_m: 150, safe_zone: true, grace_minutes: 5 }));
  assert.equal(zone.status, 201); assert.deepEqual([zone.json.safe_zone, zone.json.grace_minutes], [true, 5]);
  assert.equal((await alice('POST', url('/places'), { label: 'Tiny', lat: 12.9, lon: 77.5, radius_m: 40, safe_zone: true })).json.error, 'radius_too_small_for_alerts', 'a small circle means false alerts');
  assert.equal((await bob('PUT', `/api/places/${zone.json.id}`, { label: 'x', lat: 1, lon: 1 })).status, 403, 'a caregiver who is not connected cannot change it');
  const moved = (await alice('PUT', `/api/places/${zone.json.id}`, { ...zone.json, radius_m: 200 })).json; assert.equal(moved.radius_m, 200);

  const at = (lat, lon) => alice('POST', url('/live/samples'), { device: { kind: 'simulator', label: 'Test phone' }, samples: [{ kind: 'lat', value: lat, ts: new Date().toISOString() }, { kind: 'lon', value: lon, ts: new Date().toISOString() }] });
  const alerts = async () => (await alice('GET', url('/zone-alerts'))).json;
  await at(12.9716, 77.5946);                                     // first reading, inside: no event
  assert.deepEqual(await alerts(), []);
  const left = (await at(12.9816, 77.5946)).json;                  // about 1.1 km away
  assert.equal(left.geofences[0].transition, 'left');
  assert.deepEqual(await alerts(), [], 'inside the grace period nothing is raised');
  await q("UPDATE zone_alerts SET left_at = now() - interval '6 minutes' WHERE patient_id=$1 AND status='pending'", [P.id]);
  const raised = await alerts(); assert.equal(raised.length, 1); assert.equal(raised[0].status, 'raised'); assert.equal(raised[0].label, 'Safe Home');
  assert.ok((await q("SELECT 1 FROM care_logs WHERE patient_id=$1 AND logged_by='Safe zone' AND text LIKE 'Left Safe Home%'", [P.id])).rows.length === 1, 'the care log notes it');
  assert.equal((await alice('POST', url(`/zone-alerts/${raised[0].id}/ack`))).status, 200);
  assert.equal((await alerts())[0].status, 'acknowledged');
  assert.equal((await bob('GET', url('/zone-alerts'))).status, 403);

  await at(12.9716, 77.5946);                                     // back home
  assert.equal((await alerts())[0].status, 'resolved'); assert.equal((await alerts())[0].resolved_by, 'returned');

  // a quick walk out and back inside the grace period raises nothing
  await at(12.9816, 77.5946); await at(12.9716, 77.5946);
  assert.equal((await alerts()).filter((a) => a.status === 'raised').length, 0);
  assert.equal((await alice('GET', '/api/config/maps')).json.min_alert_radius_m, 100);
});

test('the Remind tab: belongings, things to remember and to do are sorted from what was said, the newest place wins, the glasses can report, and the voice answers where things are', async () => {
  const { classifyPlain, _setSorterForTests } = await import('../src/reminders.js');
  const { _setVoiceForTests } = await import('../src/voice.js');
  assert.deepEqual(classifyPlain('I left my glasses on the kitchen table.')[0], { kind: 'belonging', item: 'glasses', place: 'on the kitchen table', detail: null, when_text: null });
  assert.equal(classifyPlain('Okay, just, just remember till, uh, 64th page I read.')[0].detail, 'read up to page 64');
  assert.equal(classifyPlain('The tea was lovely today.').length, 0, 'ordinary talk is not a reminder');
  assert.equal(classifyPlain('Sushila sat with her in the garden and the jasmine was in flower.').length, 0, 'in flower is not a place');

  await newEntry('I put the spectacles in the drawer of the bedside table.');
  await newEntry('Okay, just, just remember till, uh, 64th page I read.');
  await newEntry('I need to call the pharmacy tomorrow morning.');
  const t1 = (await alice('GET', url('/reminders'))).json;
  const spec = t1.belongings.find((b) => b.item === 'spectacles');
  assert.ok(spec && /in the drawer/.test(spec.place) && spec.source_kind === 'typed');
  assert.ok(t1.remember.some((r) => r.detail === 'read up to page 64'));
  assert.ok(t1.todo.some((r) => /call the pharmacy/.test(r.item)));

  // the glasses saw them somewhere newer: that is now the answer, the drawer is history
  assert.equal((await alice('POST', url('/reminders/seen'), { item: 'spectacles', place: 'on the veranda chair' })).status, 201);
  const t2 = (await alice('GET', url('/reminders'))).json;
  const spec2 = t2.belongings.find((b) => b.item === 'spectacles');
  assert.equal(spec2.place, 'on the veranda chair'); assert.equal(spec2.source_kind, 'glasses'); assert.ok(spec2.earlier.some((e) => /drawer/.test(e.place)));
  assert.equal((await alice('POST', url('/reminders/seen'), { item: 'keys' })).status, 400);

  // asking: the Remind tab's box and the voice
  const a1 = (await alice('POST', url('/reminders/ask'), { question: 'Where did I leave my spectacles?' })).json;
  assert.equal(a1.found, true); assert.match(a1.answer, /veranda chair/); assert.match(a1.answer, /last seen/);
  assert.equal((await alice('POST', url('/reminders/ask'), { question: 'Where is my umbrella?' })).json.found, false);
  process.env.ELEVENLABS_API_KEY = 'test-key'; _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  const v = (await admin('POST', url('/voice/turn'), { text: 'Where did I leave my spectacles?' })).json;
  assert.equal(v.kind, 'where'); assert.match(v.reply, /veranda chair/); assert.ok(v.trace.some((x) => /seen by the glasses/.test(x)));
  assert.equal((await admin('POST', url('/voice/turn'), { text: 'Where is my umbrella?' })).json.kind, 'where');
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;

  // an AI sorter is optional, sees masked words, and only what was said is kept
  process.env.OPENROUTER_API_KEY = 'test-key'; delete process.env.PORTFOLIO_AI;
  let sent; _setSorterForTests(async (m) => { sent = m; return JSON.stringify({ items: [{ kind: 'belonging', item: 'reading lamp', place: 'in the study', detail: null, when: null }, { kind: 'belonging', item: 'diamond ring', place: 'in the safe', detail: null, when: null }] }); });
  await newEntry('Meera said the reading lamp is in the study.');
  const t3 = (await alice('GET', url('/reminders'))).json;
  assert.ok(t3.belongings.some((b) => b.item === 'reading lamp' && b.place === 'in the study'));
  assert.ok(!t3.belongings.some((b) => b.item === 'diamond ring'), 'an item the words never said is dropped');
  assert.ok(!/Meera/.test(JSON.stringify(sent)), 'names are masked before the model');
  _setSorterForTests(); process.env.OPENROUTER_API_KEY = ''; process.env.PORTFOLIO_AI = 'off';

  // a person marks things done or not wanted; another patient's caregiver cannot touch them
  assert.equal((await alice('POST', `/api/reminders/${t3.todo[0].id}/done`)).status, 200);
  assert.ok(!(await alice('GET', url('/reminders'))).json.todo.some((x) => x.id === t3.todo[0].id));
  assert.equal((await bob('POST', `/api/reminders/${t3.remember[0].id}/dismiss`)).status, 403);
});

test('recognition on the phone: the server lists who can be recognised (agreed, has a photo, not passed away) and accepts only a person from that list', async () => {
  const { encrypt } = await import('../src/crypto.js');
  process.env.PHOTO_ENC_KEY = 'ab'.repeat(32);
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true } });
  const mk = async (name, rel, consent, photo) => {
    const c = (await q("INSERT INTO contacts (patient_id, name, relationship, circle, consent_noted) VALUES ($1,$2,$3,'other',$4) RETURNING id", [P.id, name, rel, consent])).rows[0];
    if (photo) { const e = encrypt(Buffer.from('jpeg')); await q("INSERT INTO photos (patient_id, contact_id, label, mime, iv, data) VALUES ($1,$2,'x','image/jpeg',$3,$4)", [P.id, c.id, e.iv, e.data]); }
    return c.id;
  };
  const ok = await mk('Face Ok', 'Neighbour', true, true);
  const noConsent = await mk('Face NoConsent', 'Neighbour', false, true);
  const noPhoto = await mk('Face NoPhoto', 'Neighbour', true, false);
  const gone = await mk('Face Gone', 'Friend, late', true, true);

  const list = (await admin('GET', url('/vision/enrol'))).json;
  const ids = list.map((x) => x.contact_id);
  assert.ok(ids.includes(ok)); assert.ok(!ids.includes(noConsent) && !ids.includes(noPhoto) && !ids.includes(gone));
  assert.ok(list.find((x) => x.contact_id === ok).photo_id, 'the photo is fetched from the encrypted store, not sent here');

  await q('DELETE FROM recall_sessions WHERE patient_id=$1', [P.id]);
  const seen = (body) => admin('POST', url('/vision/seen'), body);
  const hit = await seen({ contact_id: ok }); assert.equal(hit.status, 200); assert.equal(hit.json.recognised, true); assert.equal(hit.json.recall.started, true);
  assert.equal((await seen({ contact_id: noConsent })).json.error, 'not_recognisable', 'no agreement, no recognition');
  assert.equal((await seen({ contact_id: gone })).json.error, 'not_recognisable');
  assert.equal((await seen({ contact_id: 999999 })).json.error, 'not_recognisable');
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': false } });
  assert.equal((await admin('GET', url('/vision/enrol'))).status, 403);
  assert.equal((await seen({ contact_id: ok })).status, 403);
  assert.equal((await bob('GET', url('/vision/enrol'))).status, 403);
});

test('recall nudges use a recent shared moment, adapt the wait per person, leave a candidate memory for a caregiver, and unknown faces are only counted', async () => {
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true, 'consent.voice': true } });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  const { _setVoiceForTests } = await import('../src/voice.js'); _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  const pal = (await q("INSERT INTO contacts (patient_id, name, relationship, mention, circle, consent_noted) VALUES ($1,'Momentia Pal','Neighbour','Plays chess in the park','other', TRUE) RETURNING id", [P.id])).rows[0];
  await newEntry('Momentia Pal said she fell in the garden and was upset.');   // older and upsetting: never quoted
  await newEntry('Momentia Pal visited on Friday and they had tea together.');
  await admin('PUT', url('/recall-settings'), { enabled: true, wait_seconds: 10, max_levels: 3 });
  await q('DELETE FROM recall_sessions WHERE patient_id=$1', [P.id]); await q('DELETE FROM recall_person_wait WHERE patient_id=$1', [P.id]);
  const age = () => q("UPDATE recall_sessions SET started_at=now() - interval '60 seconds', touched_at=now() - interval '60 seconds', last_nudge_at=CASE WHEN last_nudge_at IS NULL THEN NULL ELSE now() - interval '60 seconds' END WHERE patient_id=$1 AND ended_at IS NULL", [P.id]);
  const seen = (b) => admin('POST', url('/vision/seen'), b);

  const s1 = (await seen({ simulate_contact_id: pal.id })).json; assert.equal(s1.recall.wait_seconds, 10);
  await age(); assert.equal((await admin('POST', url('/voice/nudge'))).json.kind, 'nudge');   // level 1
  await age(); const n2 = (await admin('POST', url('/voice/nudge'))).json;                    // level 2
  assert.match(n2.reply, /Recently, this person visited on Friday/); assert.ok(!/Momentia|fell|upset/.test(n2.reply), 'no name, nothing upsetting');
  assert.ok(n2.trace.some((t) => /recent moment from a diary line/.test(t)));

  // she places the person after two nudges: a candidate memory waits for a caregiver, and the wait does not change (two nudges is neither quick nor a struggle)
  const praise = (await admin('POST', url('/voice/turn'), { text: 'It is Momentia!' })).json; assert.equal(praise.kind, 'recalled');
  const cand = (await engine.candidates(P.id)).find((c) => /Placed Momentia Pal after 2 gentle nudges/.test(c.text));
  assert.ok(cand, 'a candidate memory'); assert.equal(cand.speaker, 'system');
  const forget = () => q("UPDATE recall_sessions SET ended_at = COALESCE(ended_at, now()) - interval '20 minutes' WHERE patient_id=$1", [P.id]);
  await forget();
  assert.equal((await seen({ simulate_contact_id: pal.id })).json.recall.wait_seconds, 10);
  // placed on their own, no nudge: next time they are given a little longer
  await admin('POST', url('/voice/turn'), { text: 'Oh, Momentia is here' }); await forget();
  const quick = (await seen({ simulate_contact_id: pal.id })).json; assert.equal(quick.recall.wait_seconds, 12, 'quick recall lengthens the wait by 2 seconds');
  assert.ok(quick.trace.some((t) => t.includes('adapted +2s for this person')));
  // all the nudges used and still not placed: a little less
  for (let i = 0; i < 3; i++) { await age(); assert.equal((await admin('POST', url('/voice/nudge'))).json.kind, 'nudge'); }
  await forget();
  const hard = (await seen({ simulate_contact_id: pal.id })).json; assert.equal(hard.recall.wait_seconds, 10, 'a struggle shortens it again');

  // faces nobody recognises are only counted
  for (let i = 0; i < 3; i++) assert.equal((await admin('POST', url('/vision/unknown'))).status, 200);
  assert.equal((await admin('GET', url('/vision/unknown'))).json.seen_today, 3);
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('live transcript: a single-use token is given only with the key and the patient agreeing, and a failure is said gently', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  let fail = false;
  _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3'), liveToken: async () => { if (fail) throw new Error('down'); return 'tok-123'; } });
  const tok = () => admin('POST', url('/voice/live-token'));
  delete process.env.ELEVENLABS_API_KEY;
  assert.equal((await tok()).status, 503);
  process.env.ELEVENLABS_API_KEY = 'test-key';
  const ok = await tok();
  assert.equal(ok.status, 200); assert.equal(ok.json.token, 'tok-123');
  fail = true;
  assert.equal((await tok()).status, 422);
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('captured: the team sees what the voice and camera produced and what it became, and the patient does not', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  await admin('POST', url('/voice/turn'), { text: 'Meera brought me flowers today.' });
  const c = await admin('GET', url('/captured'));
  assert.equal(c.status, 200);
  assert.ok(c.json.lines.some((l) => /Meera brought me flowers/.test(l.text)), 'the spoken line is listed');
  assert.ok(Array.isArray(c.json.practice) && Array.isArray(c.json.seen) && Array.isArray(c.json.trail));
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('unknown face snapshot: held as a blank new person, only the team sees it, naming or rejecting it is the caregiver\'s, and rejecting deletes it', async () => {
  process.env.PHOTO_ENC_KEY = 'ab'.repeat(32);
  const snap = `data:image/jpeg;base64,${Buffer.from('a small face').toString('base64')}`;
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': false } });
  assert.equal((await admin('POST', url('/vision/snapshot'), { image: snap })).status, 403, 'camera consent first');
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true } });
  assert.equal((await admin('POST', url('/vision/snapshot'), { image: 'nope' })).status, 400);
  const a = await admin('POST', url('/vision/snapshot'), { image: snap });
  assert.equal(a.status, 201); assert.equal(a.json.saved, true);
  const card = (await admin('GET', url('/acquaintances'))).json.people.find((p) => p.id === a.json.acquaintance_id || String(p.id) === String(a.json.acquaintance_id));
  assert.ok(card && card.snapshot_id && /^New person/.test(card.name) && card.status === 'noticed', 'a blank new person card');
  const img = await admin('GET', url(`/vision/snapshot/${card.snapshot_id}`));
  assert.equal(img.status, 200);
  // naming it keeps it; a name already in use is refused
  const named = await admin('POST', url(`/vision/snapshot/${card.snapshot_id}/name`), { name: 'Anita Rao' });
  assert.equal(named.status, 200);
  const b = await admin('POST', url('/vision/snapshot'), { image: snap });
  assert.equal((await admin('POST', url(`/vision/snapshot/${(await q('SELECT snapshot_id FROM acquaintances WHERE id=$1', [b.json.acquaintance_id])).rows[0].snapshot_id}/name`), { name: 'anita rao' })).status, 409);
  // rejecting deletes the snapshot itself
  const sid = (await q('SELECT snapshot_id FROM acquaintances WHERE id=$1', [b.json.acquaintance_id])).rows[0].snapshot_id;
  assert.equal((await admin('POST', `/api/acquaintances/${b.json.acquaintance_id}/dismiss`)).status, 200);
  assert.equal((await q('SELECT 1 FROM face_snapshots WHERE id=$1', [sid])).rows.length, 0);
  // at most five wait at once
  for (let i = 0; i < 5; i++) await admin('POST', url('/vision/snapshot'), { image: snap });
  assert.equal((await admin('POST', url('/vision/snapshot'), { image: snap })).json.saved, false);
});

test('conversation while the camera is on: words only, written in the diary under the person in view, and renamed with them', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  _setVoiceForTests({ transcribe: async () => 'x', speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key'; process.env.PHOTO_ENC_KEY = 'ab'.repeat(32);
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true, 'consent.voice': false } });
  assert.equal((await admin('POST', url('/vision/heard'), { text: 'I work at the bakery' })).status, 403, 'needs the voice agreement too');
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true, 'consent.voice': true } });
  assert.equal((await admin('GET', url('/vision/status'))).json.listen, true);
  await q('DELETE FROM acquaintances WHERE patient_id=$1 AND snapshot_id IS NOT NULL', [P.id]);
  const snap = `data:image/jpeg;base64,${Buffer.from('a face').toString('base64')}`;
  const s1 = await admin('POST', url('/vision/snapshot'), { image: snap });
  assert.equal(s1.status, 201); assert.match(s1.json.name, /^New person \d+$/);
  const heard = await admin('POST', url('/vision/heard'), { text: 'I work at the bakery near the station', acquaintance_id: s1.json.acquaintance_id });
  assert.equal(heard.status, 201); assert.equal(heard.json.with, s1.json.name);
  const line = (await q("SELECT text, source FROM entries WHERE patient_id=$1 AND source='glasses' ORDER BY id DESC LIMIT 1", [P.id])).rows[0];
  assert.equal(line.text, `Talking with ${s1.json.name}: I work at the bakery near the station`);
  // naming the new person carries what was heard to their real name
  const sid = (await q('SELECT snapshot_id FROM acquaintances WHERE id=$1', [s1.json.acquaintance_id])).rows[0].snapshot_id;
  assert.equal((await admin('POST', url(`/vision/snapshot/${sid}/name`), { name: 'Raksha Nair' })).status, 200);
  assert.match((await q("SELECT text FROM entries WHERE patient_id=$1 AND source='glasses' ORDER BY id DESC LIMIT 1", [P.id])).rows[0].text, /^Talking with Raksha Nair:/);
  assert.equal((await admin('GET', url('/captured'))).json.newcomers.some((n) => n.name === 'Raksha Nair'), true);
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('camera conversation accuracy: clips go to the same transcriber with the patient\'s language, and stutters, mis-hearings and single sounds are dropped', async () => {
  const { cleanHeard } = await import('../src/language.js');
  assert.equal(cleanHeard('A-a-a-a-'), ''); assert.equal(cleanHeard('O-o-o-o-'), ''); assert.equal(cleanHeard('Hi, hi, hi.'), '');
  assert.equal(cleanHeard('So, это бар.'), '', 'another script when English is expected');
  assert.equal(cleanHeard('Ай-ай-ай.', 'hi'), '');
  assert.equal(cleanHeard("That's a bank near the station."), "That's a bank near the station.");
  const { _setVoiceForTests } = await import('../src/voice.js');
  const seen = [];
  _setVoiceForTests({ transcribe: async (b, m, o) => { seen.push(o); return 'I work at the bakery by the station'; }, speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true, 'consent.voice': true } });
  const out = await admin('POST', url('/vision/heard'), { audio: `data:audio/webm;base64,${Buffer.from('clip').toString('base64')}` });
  assert.equal(out.status, 201); assert.equal(out.json.text, 'I work at the bakery by the station');
  assert.match(seen[0].language, /^[a-z]{2}$/, 'the transcriber is told the patient language');
  assert.equal((await admin('POST', url('/vision/heard'), { text: 'Uh-uh-uh-uh' })).json.saved, false);
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});

test('greeting by name joins a new face to someone known: photo and lines move, the face resolves to them, and a caregiver can undo it', async () => {
  process.env.PHOTO_ENC_KEY = 'ab'.repeat(32);
  await admin('PUT', url('/intake'), { answers: { 'consent.camera': true, 'consent.voice': true } });
  await q('DELETE FROM acquaintances WHERE patient_id=$1 AND snapshot_id IS NOT NULL', [P.id]);
  const snap = `data:image/jpeg;base64,${Buffer.from('a face').toString('base64')}`;
  const shak = (await q("INSERT INTO acquaintances (patient_id, name, name_key, status) VALUES ($1,'Shakti','shakti','noticed') ON CONFLICT (patient_id, name_key) DO UPDATE SET status='noticed', snapshot_id=NULL, merged_into=NULL RETURNING id", [P.id])).rows[0];
  const np = await admin('POST', url('/vision/snapshot'), { image: snap });
  assert.equal(np.status, 201);
  await admin('POST', url('/vision/heard'), { text: 'I am very happy to see you today', acquaintance_id: np.json.acquaintance_id });
  const hi = await admin('POST', url('/vision/heard'), { text: 'Hi Shakti, how are you doing?', acquaintance_id: np.json.acquaintance_id });
  assert.equal(hi.status, 201); assert.equal(hi.json.merged_to.name, 'Shakti'); assert.equal(String(hi.json.acquaintance_id), String(shak.id));
  const lines = (await q("SELECT text FROM entries WHERE patient_id=$1 AND source='glasses' AND text LIKE 'Talking with Shakti:%' ORDER BY id DESC LIMIT 2", [P.id])).rows;
  assert.equal(lines.length, 2, 'both lines now read under Shakti');
  const faces = (await admin('GET', url('/vision/faces'))).json;
  assert.ok(faces.some((f) => String(f.acquaintance_id) === String(shak.id)), 'the held photo now belongs to Shakti');
  // later speech with the old card goes to Shakti
  const later = await admin('POST', url('/vision/heard'), { text: 'Lovely weather this morning today', acquaintance_id: np.json.acquaintance_id });
  assert.equal(later.json.with, 'Shakti');
  const web = (await admin('GET', url('/acquaintances'))).json.people.find((p) => String(p.id) === String(shak.id));
  assert.equal(web.linked.length, 1); assert.ok(web.snapshot_id, 'Shakti now shows the photo');
  // undo
  assert.equal((await admin('POST', url(`/vision/merge/${web.linked[0].id}/undo`))).status, 200);
  assert.equal((await q("SELECT status FROM acquaintances WHERE id=$1", [np.json.acquaintance_id])).rows[0].status, 'noticed');
  assert.equal((await q("SELECT count(*)::int AS n FROM entries WHERE patient_id=$1 AND text LIKE 'Talking with New person%'", [P.id])).rows[0].n >= 2, true, 'lines went back to the new person');
});

test('hands-free: asleep it answers only to Memora, questions are kept apart from notes', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  let said = 'Who is Meera?';
  _setVoiceForTests({ transcribe: async () => said, speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  await admin('PUT', url('/intake'), { answers: { 'consent.voice': true } });
  await admin('PUT', url('/recall-settings'), { enabled: false, wait_seconds: 20, max_levels: 3 });
  await q('UPDATE recall_sessions SET ended_at=now() WHERE patient_id=$1 AND ended_at IS NULL', [P.id]);
  const clip = { audio: `data:audio/webm;base64,${Buffer.from('clip').toString('base64')}`, wake: true };
  assert.equal((await admin('POST', url('/voice/turn'), clip)).json.ignored, true, 'no name, no answer, nothing saved');
  said = 'Memora';
  const awake = await admin('POST', url('/voice/turn'), clip);
  assert.equal(awake.json.kind, 'awake');
  said = 'Hey Memora, who is Meera?';
  const asked = await admin('POST', url('/voice/turn'), clip);
  assert.equal(asked.json.kind, 'question'); assert.equal(asked.json.heard, 'who is Meera?');
  const cap = (await admin('GET', url('/captured'))).json;
  assert.ok(cap.qa.some((x) => x.heard === 'who is Meera?' && x.kind === 'question' && x.reply), 'the question and answer are listed on their own');
  assert.ok(!cap.lines.some((l) => /who is Meera/i.test(l.text)), 'and are not mixed in with the notes');
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});
