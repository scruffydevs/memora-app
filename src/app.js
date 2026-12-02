import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { q } from './db.js';
import { wrap } from './util.js';
import { loadUser, requireUser, requireAdmin, canAccess, patientReadOnly } from './auth.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import core from './routes/core.js';
import caregiver from './routes/caregiver.js';
import arena from './routes/arena.js';
import live from './routes/live.js';
import memory from './routes/memory.js';
import overview from './routes/overview.js';
import daily from './routes/daily.js';
import showcase from './routes/showcase.js';
import onboarding from './routes/onboarding.js';
import graph from './routes/graph.js';
import family from './routes/family.js';
import voice from './routes/voice.js';
import vision from './routes/vision.js';
import knowledge from './routes/knowledge.js';
import acquaintances from './routes/acquaintances.js';
import zones from './routes/zones.js';
import reminders from './routes/reminders.js';
import captured from './routes/captured.js';
import { monitor, snapshot, PAGE, SCRIPT } from './monitor.js';
import patientActivity from './routes/activity.js';

// Every patient-scoped request is checked here, before any route runs:
// a caregiver only reaches patients they are actively connected to. Admins (the Memora team) reach all.
const guardPatient = (getId) => async (req, res, next) => {
  try {
    const id = Number(getId(req));
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'patient_id_required' });
    if (!(await canAccess(req.user, id))) return res.status(403).json({ error: 'forbidden' });
    next();
  } catch (e) { next(e); }
};

// Routes addressed by a record id (/contacts/5, /logs/9 ...): find the record's patient, then check access.
const RESOURCES = { contacts: 'contacts', logs: 'care_logs', photos: 'photos', observations: 'observations', medicines: 'medicines', places: 'places', memories: 'memories', acquaintances: 'acquaintances', reminders: 'reminders' };
const guardResource = (table) => async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'bad_id' });
    const row = (await q(`SELECT patient_id FROM ${table} WHERE id=$1`, [id])).rows[0];
    if (!row) return res.status(404).json({ error: 'not_found' });
    if (!(await canAccess(req.user, row.patient_id))) return res.status(403).json({ error: 'forbidden' });
    next();
  } catch (e) { next(e); }
};

// The safe-zone setup screen loads Google Maps in the browser, so those addresses are allowed, but only when a map key is configured.
const MAPS = Boolean(process.env.GOOGLE_MAPS_API_KEY);
const LIVE_VOICE = Boolean(process.env.ELEVENLABS_API_KEY); // the phone opens its live transcription connection straight to ElevenLabs
const CSP = [
  "default-src 'self'",
  `img-src 'self' blob: data:${MAPS ? ' https://maps.gstatic.com https://maps.googleapis.com https://*.googleusercontent.com https://*.ggpht.com' : ''}`,
  "media-src 'self' blob: data:",
  `worker-src 'self' blob:`,
  `script-src 'self' 'wasm-unsafe-eval'${MAPS ? ' https://maps.googleapis.com' : ''}`,
  `style-src 'self' 'unsafe-inline'${MAPS ? ' https://fonts.googleapis.com' : ''}`,
  `font-src 'self'${MAPS ? ' https://fonts.gstatic.com' : ''}`,
  `connect-src 'self'${MAPS ? ' https://maps.googleapis.com https://places.googleapis.com' : ''}${LIVE_VOICE ? ' wss://api.elevenlabs.io' : ''}`,
  "frame-ancestors 'none'",
].join('; ');

// The on-device face marker is a 15 MB WebAssembly file. Sent as it is, a phone on a slow connection can take a minute; compressed it is about a
// quarter of that. Only those files are compressed (and kept in memory once made), never the live streams or the API.
const gzCache = new Map();
const TYPES = { '.wasm': 'application/wasm', '.js': 'application/javascript; charset=UTF-8', '.tflite': 'application/octet-stream', '.bin': 'application/octet-stream', '.json': 'application/json' };
const gzipLarge = (root) => (req, res, next) => {
  const ext = path.extname(req.path);
  if (req.method !== 'GET' || !TYPES[ext] || !(req.path.startsWith('/mediapipe/') || req.path.startsWith('/facemodels/')) || !/\bgzip\b/.test(req.get('accept-encoding') || '')) return next();
  const file = path.normalize(path.join(root, decodeURIComponent(req.path)));
  if (!file.startsWith(root) || !fs.existsSync(file)) return next();
  const key = `${file}|${fs.statSync(file).mtimeMs}`;
  if (!gzCache.has(key)) gzCache.set(key, zlib.gzipSync(fs.readFileSync(file), { level: 6 }));
  const body = gzCache.get(key);
  return res.set({ 'Content-Type': TYPES[ext], 'Content-Encoding': 'gzip', 'Content-Length': String(body.length), Vary: 'Accept-Encoding', 'Cache-Control': 'public, max-age=31536000, immutable' }).end(body);
};

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the platform's HTTPS proxy

  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': CSP,
    });
    next();
  });

  // Same-origin by default (the API serves the web app). Only allow another origin if WEB_ORIGIN is set.
  const origins = (process.env.WEB_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origins.length) app.use(cors({ origin: origins, credentials: true }));
  app.use(express.json({ limit: '3mb' })); // photos arrive as small base64 images

  // The live monitor: every figure comes from real requests (see src/monitor.js). Open to read, since it shows counts and timings only.
  app.use(monitor());
  const own = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'";
  app.get('/monitor', (_req, res) => res.set({ 'Content-Security-Policy': own, 'Cache-Control': 'no-store' }).type('html').send(PAGE));
  app.get('/monitor/page.js', (_req, res) => res.set({ 'Content-Security-Policy': own, 'Cache-Control': 'no-store' }).type('js').send(SCRIPT));
  app.get('/monitor/data', (_req, res) => res.set('Cache-Control', 'no-store').json(snapshot()));

  app.get('/health', wrap(async (_req, res) => { await q('SELECT 1'); res.json({ ok: true }); }));

  // The Android app loads its screens from the phone (https://localhost), not from this site, so its calls are
  // cross-origin. It signs in with a bearer token and never sends cookies, so no credentials are allowed here.
  const APP_ORIGINS = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin && APP_ORIGINS.has(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Memora-Client', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Max-Age': '600' });
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });

  const api = express.Router();
  api.use(loadUser);
  api.use('/auth', authRoutes);
  api.use(requireUser);
  api.use(patientReadOnly); // a patient may read their own data and review memories, nothing else
  api.use('/admin/showcase', requireAdmin, showcase);
  api.use('/admin', requireAdmin, adminRoutes);

  api.use('/patients/:id', guardPatient((req) => req.params.id));
  api.use(['/entries', '/receipts'], guardPatient((req) => req.query.patientId ?? req.body?.patientId));
  api.use('/ask', guardPatient((req) => req.body?.patientId));
  for (const [seg, table] of Object.entries(RESOURCES)) api.use(`/${seg}/:id`, guardResource(table));

  api.use(core);
  api.use(caregiver);
  api.use(arena);
  api.use(live);
  api.use(memory);
  api.use(overview);
  api.use(daily);
  api.use(onboarding);
  api.use(graph);
  api.use(family);
  api.use(voice);
  api.use(vision);
  api.use(knowledge);
  api.use(acquaintances);
  api.use(zones);
  api.use(reminders);
  api.use(captured);
  api.use(patientActivity);
  api.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use('/api', api);

  // The Android app is a thin shell that opens this address, so a new version of the screens reaches every phone the next time the
  // app is opened, with no new APK. Its build (web/dist-app, made by `npm run build`) is served under /app. The page itself is never
  // cached; the files it names are fingerprinted, so they can be cached for good.
  const appDist = process.env.APP_DIST || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist-app');
  if (fs.existsSync(path.join(appDist, 'index.html'))) {
    const page = (res) => res.set('Cache-Control', 'no-cache, must-revalidate');
    app.use('/app', gzipLarge(appDist));
    app.use('/app', express.static(appDist, { index: 'index.html', setHeaders: (res, file) => (file.endsWith('.html') ? page(res) : res.set('Cache-Control', 'public, max-age=31536000, immutable')) }));
    app.get(/^\/app(\/.*)?$/, (_req, res) => { page(res); res.sendFile(path.join(appDist, 'index.html')); });
    // The Android app's WebView names itself in X-Requested-With (the app id). Any page it asks for is the app, whatever address it was
    // given, so a phone can never land on the website's front page by mistake.
    app.use((req, res, next) => {
      const fromApp = req.get('x-requested-with') === 'app.memora.mobile';
      if (fromApp && req.method === 'GET' && !/^\/(api|health|app)(\/|$)/.test(req.path) && !/\.[a-z0-9]+$/i.test(req.path) && (req.get('accept') || '').includes('text/html')) { page(res); return res.sendFile(path.join(appDist, 'index.html')); }
      return next();
    });
  }

  // If the web app has been built (web/dist), serve it from the same URL. One deploy, one app slot.
  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(gzipLarge(dist));
    app.use(express.static(dist));
    app.get(/^\/(?!api\/|health).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
