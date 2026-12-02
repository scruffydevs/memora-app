// The Android app is a thin shell that opens /app on the server, so the server must hand out the app build correctly:
// the page is never cached (a new version reaches phones at once), the fingerprinted files are, and /api is untouched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memora-app-'));
fs.mkdirSync(path.join(dir, 'assets'));
fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Memora app</title><script src="/app/assets/index-abc123.js"></script>');
fs.writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
process.env.APP_DIST = dir;
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAIL = 'admin@memora.test';
process.env.ADMIN_PASSWORD = 'correct horse battery';

const { pool } = await import('../src/db.js');
const { runMigrations } = await import('../src/migrate.js');
const { bootstrapAdmin } = await import('../src/bootstrap.js');
const { createApp } = await import('../src/app.js');

let server; let base;
before(async () => { await runMigrations(); await bootstrapAdmin(); server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`; });
after(async () => { server.close(); await pool.end(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the app build is served under /app: page never cached, files cached for good, deep links open the app, API untouched', async () => {
  for (const p of ['/app', '/app/', '/app/anything/deep']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p); assert.match(await r.text(), /Memora app/);
    assert.match(r.headers.get('cache-control'), /no-cache/, `${p} is never cached, so a new version reaches phones at once`);
  }
  const js = await fetch(`${base}/app/assets/index-abc123.js`);
  assert.equal(js.status, 200); assert.match(js.headers.get('cache-control'), /immutable/);
  assert.match(js.headers.get('content-security-policy') || '', /media-src 'self' blob: data:/, 'the spoken reply can play');
  assert.equal((await fetch(`${base}/api/nothing-here`)).status, 401, 'the API is not swallowed by the app route');
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('a page asked for by the Android app is always the app, whatever address it was given; a browser is not affected', async () => {
  const fromApp = { 'X-Requested-With': 'app.memora.mobile', Accept: 'text/html' };
  for (const p of ['/', '/caregiver', '/admin']) {
    const r = await fetch(base + p, { headers: fromApp });
    assert.equal(r.status, 200, p); assert.match(await r.text(), /Memora app/, `${p} is the app for the app`);
  }
  const browser = await fetch(base + '/', { headers: { Accept: 'text/html' } });
  assert.doesNotMatch(await browser.text(), /Memora app/, 'a browser still gets the website');
  assert.equal((await fetch(base + '/api/nothing-here', { headers: fromApp })).status, 401, 'the API is not affected');
});

test('the large face-marker files are sent compressed to a browser that accepts it, and unchanged to one that does not', async () => {
  fs.mkdirSync(path.join(dir, 'mediapipe', 'wasm'), { recursive: true });
  const body = Buffer.alloc(200000, 7);
  fs.writeFileSync(path.join(dir, 'mediapipe', 'wasm', 'vision_wasm_internal.wasm'), body);
  const gz = await fetch(`${base}/app/mediapipe/wasm/vision_wasm_internal.wasm`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(gz.headers.get('content-encoding'), 'gzip'); assert.equal(gz.headers.get('content-type'), 'application/wasm'); assert.match(gz.headers.get('cache-control'), /immutable/);
  assert.ok(Number(gz.headers.get('content-length')) < body.length / 10, 'much smaller on the wire'); assert.deepEqual(Buffer.from(await gz.arrayBuffer()), body, 'and the same file once opened');
  const plain = await fetch(`${base}/app/mediapipe/wasm/vision_wasm_internal.wasm`, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(plain.headers.get('content-encoding'), null); assert.equal(Buffer.from(await plain.arrayBuffer()).length, body.length);
});

test('the monitor shows real traffic: requests, errors, latency and active devices come from what the server handled, and it does not count itself', async () => {
  const get = async () => (await fetch(`${base}/monitor/data`)).json();
  const before0 = await get();
  await fetch(`${base}/health`); await fetch(`${base}/health`);
  await fetch(`${base}/api/patients`); // not signed in: refused (4xx), not a failure
  await get(); await get(); // the monitor's own polling is not counted
  const after0 = await get();
  assert.equal(after0.requests_5m - before0.requests_5m, 3, 'three real requests, none from the monitor itself');
  assert.equal(after0.client_errors_5m - before0.client_errors_5m, 1);
  assert.equal(after0.failed_5m, before0.failed_5m);
  assert.ok(after0.avg_ms_5m >= 0 && after0.p95_ms_5m >= 0 && after0.active_5m >= 1);
  assert.ok(after0.recent.some((r) => r.route === '/health' && r.status === 200));
  assert.ok(after0.recent.every((r) => !('who' in r) && !/[?]/.test(r.route)), 'no identities and no query strings');
  assert.equal((await fetch(`${base}/monitor`)).status, 200);
  assert.match(await (await fetch(`${base}/monitor/page.js`)).text(), /monitor\/data/);
});
