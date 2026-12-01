// The on-device face detector (MediaPipe) is served from our own site, not a CDN, so the phone loads it from the same place as the app and
// no picture or request ever goes to a third party. The runtime comes from the npm package; the small face model sits in public/mediapipe.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(web, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const to = path.join(web, 'public', 'mediapipe', 'wasm');
if (!existsSync(from)) { console.warn('mediapipe runtime not installed: face marking will be off'); process.exit(0); }
mkdirSync(to, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) cpSync(path.join(from, f), path.join(to, f));
