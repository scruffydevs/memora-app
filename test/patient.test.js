// The patient's own section: sign-in with a patient code and a PIN, and what a patient may and may not do.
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
const { addCandidate } = await import('../src/memory/store.js');
const { engine } = await import('../src/memory/engine.js');
const { record } = await import('../src/activity.js');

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
const admin = client(); const alice = client(); const pat = client(); const anon = client();
let P; let P2; let pin; let cand; let mem;
const url = (p, id = P.id) => `/api/patients/${id}${p}`;

test('setup: two patients, a caregiver, a memory and a candidate', async () => {
  resetRateLimits();
  await admin('POST', '/api/auth/login', { email: 'admin@memora.test', password: 'correct horse battery' });
  P = (await admin('POST', '/api/admin/patients', { name: 'Lakshmi Devi' })).json;
  P2 = (await admin('POST', '/api/admin/patients', { name: 'Other Patient' })).json;
  await alice('POST', '/api/auth/signup', { name: 'Alice', email: 'alice@x.test', password: 'alice long password' });
  const code = (await admin('POST', `/api/admin/patients/${P.id}/codes`, {})).json.code;
  await alice('POST', '/api/auth/connect', { code });
  mem = await engine.add({ patientId: P.id, kind: 'preference', predicate: 'likes', text: 'Likes quiet music', tier: 1, reason: 'test' }, 'Test');
  await engine.add({ patientId: P2.id, kind: 'preference', predicate: 'likes', text: 'Likes loud parties', tier: 1, reason: 'test' }, 'Test');
  const src = (await q("INSERT INTO entries (patient_id, ts, text, source, tier) VALUES ($1, now(), 'She said she likes the radio', 'voice', 1) RETURNING id", [P.id])).rows[0].id;
  cand = await addCandidate({ patientId: P.id, kind: 'preference', predicate: 'likes', text: 'Likes the radio', tier: 1, confidence: 0.4, createdBy: 'test', sources: [{ table: 'entries', id: src, tier: 1 }] }, { speaker: 'patient' });
});

test('the team sets a PIN: shown once, only a hash kept, digits only, and only the team can do it', async () => {
  let r = await admin('GET', `/api/admin/patients/${P.id}/pin`);
  assert.equal(r.json.enabled, false);
  assert.equal(r.json.patient_code, P.patient_code);

  assert.equal((await admin('POST', `/api/admin/patients/${P.id}/pin`, { pin: '12ab' })).status, 400);
  assert.equal((await admin('POST', `/api/admin/patients/${P.id}/pin`, { pin: '123' })).status, 400, 'too short');
  assert.equal((await alice('POST', `/api/admin/patients/${P.id}/pin`, {})).status, 403, 'a caregiver cannot set it');
  assert.equal((await anon('POST', `/api/admin/patients/${P.id}/pin`, {})).status, 401);

  r = await admin('POST', `/api/admin/patients/${P.id}/pin`, {});
  assert.equal(r.status, 201);
  assert.match(r.json.pin, /^\d{6}$/, 'a six-digit PIN is made when none is given');
  pin = r.json.pin;
  const row = (await q("SELECT password_hash, role, patient_id FROM users WHERE patient_id=$1", [P.id])).rows[0];
  assert.equal(row.role, 'patient');
  assert.ok(!row.password_hash.includes(pin), 'the PIN itself is never stored');
  assert.equal((await admin('GET', `/api/admin/patients/${P.id}/pin`)).json.enabled, true);
  assert.equal((await admin('POST', `/api/admin/patients/${P2.id}/pin`, { pin: '4821' })).json.pin, '4821', 'the team can choose a PIN');
});

test('signing in: the right code and PIN only, patients cannot use the normal sign-in, and guessing is slowed down', async () => {
  resetRateLimits();
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin: '000000' })).status, 401);
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: 'MP-NOPE00', pin })).status, 401, 'an unknown code looks the same as a wrong PIN');
  assert.equal((await pat('POST', '/api/auth/login', { email: `${P.patient_code.toLowerCase()}@patients.invalid`, password: pin })).status, 401, 'the normal sign-in is closed to patients');
  assert.equal((await pat('GET', '/api/auth/me')).status, 401, 'nothing was signed in by those');

  const ok = await pat('POST', '/api/auth/patient-login', { code: P.patient_code.toLowerCase(), pin });
  assert.equal(ok.status, 200, 'the code is not case sensitive');
  assert.equal(ok.json.user.role, 'patient');
  assert.equal(ok.json.user.patient_id, P.id);
  assert.equal(ok.json.patient.name, 'Lakshmi Devi');
  assert.equal((await pat('GET', '/api/auth/me')).json.user.role, 'patient');

  // guessing: too many wrong PINs for one code stop all attempts for a while
  resetRateLimits();
  const guesser = client();
  let last;
  for (let i = 0; i < 9; i++) last = await guesser('POST', '/api/auth/patient-login', { code: P.patient_code, pin: String(100000 + i) });
  assert.equal(last.status, 429);
  assert.equal((await guesser('POST', '/api/auth/patient-login', { code: P.patient_code, pin })).status, 429, 'even the right PIN waits');
  resetRateLimits();
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin })).status, 200);
});

test('a patient reads their own data and nobody else\'s', async () => {
  for (const p of ['/profile', '/graph', '/data-overview', '/daily-metrics', '/memories', '/memories/candidates', '/memory-context?q=music', '/portfolio', '/activity', '/contacts', '/medicines', '/logs', '/care-team']) {
    assert.equal((await pat('GET', url(p))).status, 200, `own ${p}`);
    assert.equal((await pat('GET', url(p, P2.id))).status, 403, `not another patient's ${p}`);
  }
  const g = (await pat('GET', url('/graph'))).json;
  assert.ok(g.nodes.some((n) => /quiet music/.test(n.text)));
  assert.ok(!JSON.stringify(g).includes('loud parties'), 'nothing from another patient');
  assert.equal((await pat('GET', '/api/admin/patients')).status, 403);
  assert.equal((await pat('GET', '/api/admin/showcase/activity')).status, 403);
  assert.deepEqual((await pat('GET', '/api/patients')).json, [], 'they are connected to no one else');
  assert.equal((await pat('GET', url('/intake'))).status, 403, 'the onboarding answers stay with the team');
  assert.equal((await pat('GET', `/api/admin/patients/${P.id}/pin`)).status, 403);

  // a patient sees their own memories in full, including Tier 0
  await engine.add({ patientId: P.id, kind: 'fact', predicate: 'manual', text: 'Keeps a note in the drawer', tier: 0, reason: 'test' }, 'Test');
  assert.ok((await pat('GET', url('/memory-context?q=drawer'))).json.memories.some((m) => /drawer/.test(m.text)));
});

test('a patient cannot change anything, except to review what is waiting for them', async () => {
  const closed = [
    ['POST', url('/logs'), { kind: 'note', text: 'x' }], ['POST', '/api/entries', { patientId: P.id, text: 'x' }], ['POST', url('/medicines'), { name: 'x' }],
    ['PUT', url('/profile'), {}], ['POST', url('/memories'), { kind: 'fact', predicate: 'manual', text: 'x', reason: 'x' }], ['POST', url('/memories/ingest'), { text: 'x' }],
    ['PUT', url('/intake'), { answers: {} }], ['POST', url('/portfolio/generate'), {}], ['POST', url('/daily-metrics'), { days: [] }], ['POST', '/api/ask', { patientId: P.id, question: 'hi' }],
    ['DELETE', `/api/memories/${mem.id}`], ['PUT', `/api/memories/${mem.id}`, { text: 'x' }], ['POST', '/api/auth/connect', { code: 'AAAAA-AAAAA' }],
  ];
  for (const [m, p, b] of closed) {
    const r = await pat(m, p, b);
    assert.ok([403].includes(r.status), `${m} ${p} is closed to a patient (got ${r.status})`);
  }
  assert.equal((await pat('POST', url('/logs'), { kind: 'note', text: 'x' })).json.error, 'read_only');

  // what is allowed: confirm, reject and give feedback on their own memories
  assert.equal((await pat('POST', `/api/memories/${mem.id}/feedback`, { signal: 'helpful' })).status, 200);
  assert.equal((await pat('POST', `/api/memories/${cand.id}/confirm`)).status, 200);
  assert.ok((await engine.search(P.id, { query: 'radio' })).length === 1, 'the confirmed statement is now a memory');
  const other = await engine.add({ patientId: P2.id, kind: 'fact', predicate: 'manual', text: 'Another patient fact', tier: 1, reason: 'test' }, 'Test');
  assert.equal((await pat('POST', `/api/memories/${other.id}/feedback`, { signal: 'wrong' })).status, 403, 'not another patient\'s memory');
  assert.equal((await pat('POST', `/api/memories/${other.id}/confirm`)).status, 403);

  // the second candidate: reject it
  const c2 = await addCandidate({ patientId: P.id, kind: 'event', predicate: 'event', text: 'Went to the market', tier: 1, confidence: 0.4, createdBy: 'test', sources: [{ table: 'manual', id: null, tier: 1, note: 'test' }] }, { speaker: 'patient' });
  assert.equal((await pat('POST', `/api/memories/${c2.id}/reject`)).status, 200);
});

test('the portfolio: a patient sees only the approved one', async () => {
  await admin('PUT', url('/intake'), { answers: { 'about.name': 'Lakshmi Devi', 'about.age': 76 } });
  const d = await admin('POST', url('/portfolio/generate'), { ai: false });
  assert.equal(d.status, 201);
  let r = (await pat('GET', url('/portfolio'))).json;
  assert.equal(r.approved, null);
  assert.equal(r.draft, undefined, 'a draft is never shown to a patient');
  assert.equal(r.can_edit, false);
  assert.equal((await pat('POST', url(`/portfolio/${d.json.version}/approve`))).status, 403);
  await admin('POST', url(`/portfolio/${d.json.version}/approve`));
  r = (await pat('GET', url('/portfolio'))).json;
  assert.equal(r.approved.version, d.json.version);
});

test('a patient\'s activity feed shows only their own events, and the team can see it too', async () => {
  record('log', P.id, 'MARK-FOR-P');
  record('log', P2.id, 'MARK-FOR-P2');
  const text = (await pat('GET', url('/activity'))).json.map((e) => e.text).join(' | ');
  assert.match(text, /MARK-FOR-P/);
  assert.ok(!text.includes('MARK-FOR-P2'), 'nothing about anyone else');
  assert.match((await admin('GET', url('/activity', P2.id))).json.map((e) => e.text).join(' | '), /MARK-FOR-P2/);
  assert.equal((await alice('GET', url('/activity'))).status, 403, 'carers use their own screens');
});

test('a new PIN signs the patient out everywhere, and switching it off closes the section', async () => {
  assert.equal((await pat('GET', '/api/auth/me')).status, 200);
  const fresh = (await admin('POST', `/api/admin/patients/${P.id}/pin`, { pin: '987654' })).json.pin;
  assert.equal((await pat('GET', '/api/auth/me')).status, 401, 'the old session is gone');
  resetRateLimits();
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin })).status, 401, 'the old PIN no longer works');
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin: fresh })).status, 200);

  assert.equal((await admin('DELETE', `/api/admin/patients/${P.id}/pin`)).status, 204);
  assert.equal((await pat('GET', '/api/auth/me')).status, 401);
  assert.equal((await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin: fresh })).status, 401);
  assert.equal((await admin('GET', `/api/admin/patients/${P.id}/pin`)).json.enabled, false);

  // the team can open any patient; patient accounts are not listed as caregivers
  assert.equal((await admin('GET', url('/graph'))).status, 200);
  const cg = (await admin('GET', '/api/admin/caregivers')).json;
  assert.ok(!cg.some((c) => /patients\.invalid/.test(c.email)));
});

test('a patient can use the voice diary on their own record only, and nothing else is opened to them by it', async () => {
  const { _setVoiceForTests } = await import('../src/voice.js');
  _setVoiceForTests({ transcribe: async () => 'hello', speak: async () => Buffer.from('mp3') });
  process.env.ELEVENLABS_API_KEY = 'test-key';
  await admin('PUT', `/api/patients/${P.id}/intake`, { answers: { 'consent.voice': true } });
  const fresh = (await admin('POST', `/api/admin/patients/${P.id}/pin`, {})).json.pin;
  resetRateLimits();
  const sign = await pat('POST', '/api/auth/patient-login', { code: P.patient_code, pin: fresh });
  assert.equal(sign.status, 200);
  assert.equal((await pat('POST', `/api/patients/${P.id}/voice/turn`, { text: 'The tea was lovely today.' })).status, 200);
  assert.equal((await pat('POST', `/api/patients/${P2.id}/voice/turn`, { text: 'hi' })).status, 403, 'not another patient');
  assert.equal((await pat('POST', `/api/patients/${P.id}/contacts`, { name: 'X' })).status, 403, 'still read only elsewhere');
  _setVoiceForTests(); delete process.env.ELEVENLABS_API_KEY;
});
