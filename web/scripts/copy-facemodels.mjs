// The on-device face networks (face-api: a small face finder, landmarks for alignment, and the 128-number face fingerprint network) come from the npm
// package and are served from our own site, so the phone loads them from the same place as the app and no picture or request goes to a third party.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(web, 'node_modules', '@vladmandic', 'face-api', 'model');
if (!existsSync(from)) { console.warn('face-api models not installed: face marking will be off'); process.exit(0); }
const to = path.join(web, 'public', 'facemodels'); mkdirSync(to, { recursive: true });
for (const n of ['tiny_face_detector_model', 'face_landmark_68_tiny_model', 'face_recognition_model']) for (const ext of ['-weights_manifest.json', '.bin']) cpSync(path.join(from, n + ext), path.join(to, n + ext));
