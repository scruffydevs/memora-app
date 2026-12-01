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
