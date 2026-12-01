// The one place the on-device vision library (face-api, which carries its own copy of TensorFlow.js) is loaded. It is fetched only when the camera
// is first used, and everything it needs is served from our own site, so no picture and no request ever goes to a third party.
// It runs on the processor: phone web views can return nothing from the graphics path, and these networks are small.
const BASE = import.meta.env.BASE_URL || '/';
let api; let loading;
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`${what} took longer than ${ms / 1000}s`)), ms))]);

export function loadApi() {
  loading ||= (async () => {
    const a = await withTimeout(import('@vladmandic/face-api'), 60000, 'loading the vision library');
    try { await a.tf.setBackend('cpu'); await a.tf.ready(); } catch { /* the default backend is used */ }
    api = a; return a;
  })().catch((e) => { loading = undefined; throw e; });
  return loading;
}

const loaded = new Set();
// Load one of the small networks by name: tinyFaceDetector, faceLandmark68TinyNet, faceRecognitionNet.
export async function loadNet(name) {
  const a = await loadApi();
  if (!loaded.has(name)) { await withTimeout(a.nets[name].loadFromUri(`${BASE}facemodels`), 90000, `loading ${name}`); loaded.add(name); }
  return a;
}
