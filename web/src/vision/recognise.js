// On-device face recognition. Each face becomes a 128-number "fingerprint" (a small network that runs in the page), and two faces are the same
// person when their fingerprints are close. The patient's own people are learned from their stored photos each time the camera starts, kept only
// in memory, and thrown away when it stops: no fingerprint is saved, and no picture is sent anywhere to be recognised.
// PROTOTYPE: a classic, modest-accuracy model. It is not a safety system, and a doubtful match is treated as no match.
import { loadNet } from './engine.js';

export const MATCH_DISTANCE = 0.5; // below this, the same person
export const MARGIN = 0.06; // and clearly closer than the next person

const status = { state: 'idle', error: null, learned: 0, of: 0 };
export const getRecogniserStatus = () => ({ ...status });
let ready;

export function loadRecogniser() {
  ready ||= (async () => {
    status.state = 'loading'; status.error = null;
    try { await loadNet('tinyFaceDetector'); await loadNet('faceLandmark68TinyNet'); await loadNet('faceRecognitionNet'); status.state = 'ready'; }
    catch (e) { ready = undefined; status.state = 'error'; status.error = e.message; throw e; }
  })();
  return ready;
}

// The fingerprint of the clearest face in an image or canvas, or null if there is no face to read.
export async function fingerprint(input) {
  await loadRecogniser();
  const api = await loadNet('tinyFaceDetector');
  const r = await api.detectSingleFace(input, new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.35 })).withFaceLandmarks(true).withFaceDescriptor();
  return r ? r.descriptor : null;
}

export const distance = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); };

// Who is this? `people` is a Map of contact id -> fingerprints. Returns { id, distance } for a clear match, or null.
export function whoIs(print, people) {
  const scored = [];
  for (const [id, prints] of people) for (const p of prints) scored.push({ id, d: distance(print, p) });
  scored.sort((a, b) => a.d - b.d);
  const best = scored[0]; if (!best || best.d > MATCH_DISTANCE) return null;
  const other = scored.find((s) => s.id !== best.id);
  if (other && other.d - best.d < MARGIN) return null; // too close to call
  return { id: best.id, distance: Math.round(best.d * 1000) / 1000 };
}

// Learn the patient's people from their stored photos. `photos` is [{ contact_id, url }]; the pictures are shown to the network and dropped.
export async function learn(photos, onProgress) {
  const people = new Map(); status.of = photos.length; status.learned = 0;
  for (const p of photos) {
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('photo could not be read')); i.src = p.url; });
      const f = await fingerprint(img);
      if (f) people.set(p.contact_id, [...(people.get(p.contact_id) || []), f]);
    } catch { /* a photo that cannot be read is skipped */ }
    status.learned += 1; onProgress?.({ ...status });
  }
  return people;
}
