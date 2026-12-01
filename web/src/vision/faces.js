// On-device face marking. A small face detector (MediaPipe BlazeFace) runs in the page, so the camera picture never leaves the phone just to
// draw a box. Each face is followed from frame to frame and given a number, so one person standing there is one face, not twenty.
// Only when a new face has stayed in view for a moment is a small crop of it handed on (for recognition); the rest is thrown away.
// The detector runs on the processor, not the graphics chip: phone web views can return nothing from the graphics path, and the model is small.
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';

const BASE = import.meta.env.BASE_URL || '/';
let detector; let native;
const status = { state: 'idle', engine: null, error: null, looks: 0, last: 0, ms: 0, progress: null };
export const getStatus = () => ({ ...status });
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`${what} took longer than ${ms / 1000}s`)), ms))]);

// Download the face marker's files first, with a count, so a slow connection shows progress instead of looking stuck. They land in the
// browser's cache, so the detector then starts from there.
async function warm(urls) {
  let total = 0; let done = 0;
  const heads = await Promise.all(urls.map((u) => fetch(u, { method: 'HEAD' }).then((r) => Number(r.headers.get('content-length')) || 0).catch(() => 0)));
  total = heads.reduce((a, b) => a + b, 0);
  for (const u of urls) {
    const res = await fetch(u); if (!res.ok) throw new Error(`${u.split('/').pop()} not found (${res.status})`);
    const reader = res.body?.getReader(); if (!reader) { await res.arrayBuffer(); continue; }
    for (;;) { const { done: end, value } = await reader.read(); if (end) break; done += value.length; status.progress = total ? `${(done / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB` : `${(done / 1e6).toFixed(1)} MB`; }
  }
  status.progress = null;
}

export function loadDetector() {
  detector ||= (async () => {
    status.state = 'loading'; status.error = null;
    try {
      await withTimeout(warm([`${BASE}mediapipe/blaze_face_short_range.tflite`, `${BASE}mediapipe/wasm/vision_wasm_internal.js`, `${BASE}mediapipe/wasm/vision_wasm_internal.wasm`]), 180000, 'downloading the face marker');
      const fileset = await withTimeout(FilesetResolver.forVisionTasks(`${BASE}mediapipe/wasm`), 20000, 'loading the face marker');
      const d = await withTimeout(FaceDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: `${BASE}mediapipe/blaze_face_short_range.tflite`, delegate: 'CPU' }, runningMode: 'VIDEO', minDetectionConfidence: 0.5 }), 40000, 'starting the face marker');
      status.state = 'ready'; status.engine = 'on-device model'; return d;
    } catch (e) {
      detector = undefined; // a failed start can be tried again
      status.progress = null;
      // the phone's own face detector, where the browser has one
      if ('FaceDetector' in window) { try { native = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 4 }); status.state = 'ready'; status.engine = 'phone detector'; return null; } catch { /* fall through */ } }
      status.state = 'error'; status.error = e.message; throw e;
    }
  })();
  return detector;
}

const iou = (a, b) => {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)); const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = x * y; return inter / (a.w * a.h + b.w * b.h - inter || 1);
};

// Follows faces between frames. A face is "steady" once it has been seen for a few frames in a row (so a flicker is not a person).
export function createTracker({ steadyFrames = 6, forgetMs = 1500 } = {}) {
  let tracks = []; let next = 1;
  return {
    update(boxes, now) {
      for (const t of tracks) t.matched = false;
      for (const b of boxes) {
        let best = null; let bestIou = 0.3;
        for (const t of tracks) if (!t.matched) { const v = iou(t.box, b); if (v > bestIou) { best = t; bestIou = v; } }
        if (best) { best.box = b; best.seen += 1; best.last = now; best.matched = true; } else tracks.push({ id: next++, box: b, seen: 1, first: now, last: now, matched: true, sent: 0, label: 'Looking' });
      }
      tracks = tracks.filter((t) => now - t.last < forgetMs);
      return tracks.map((t) => ({ ...t, steady: t.seen >= steadyFrames }));
    },
    mark(id, patch) { const t = tracks.find((x) => x.id === id); if (t) Object.assign(t, patch); },
    reset() { tracks = []; },
  };
}

// Detect faces in the current video frame, as boxes in video pixels.
let lastStamp = 0;
export async function detectFaces(video) {
  const d = await loadDetector();
  if (!video.videoWidth || video.readyState < 2) return [];
  const t0 = performance.now(); let boxes;
  if (d) {
    lastStamp = Math.max(lastStamp + 1, Math.round(t0)); // each frame needs a later timestamp than the one before
    const res = d.detectForVideo(video, lastStamp);
    boxes = (res.detections || []).map((x) => ({ x: x.boundingBox.originX, y: x.boundingBox.originY, w: x.boundingBox.width, h: x.boundingBox.height }));
  } else boxes = (await native.detect(video)).map((f) => ({ x: f.boundingBox.x, y: f.boundingBox.y, w: f.boundingBox.width, h: f.boundingBox.height }));
  status.looks += 1; status.last = boxes.length; status.ms = Math.round(performance.now() - t0);
  return boxes;
}

// A small JPEG of one face with some margin, for recognition. Never the whole frame.
export function cropFace(video, box, margin = 0.35, size = 224) {
  const mx = box.w * margin; const my = box.h * margin;
  const sx = Math.max(0, box.x - mx); const sy = Math.max(0, box.y - my);
  const sw = Math.min(video.videoWidth - sx, box.w + 2 * mx); const sh = Math.min(video.videoHeight - sy, box.h + 2 * my);
  const c = document.createElement('canvas'); const k = size / Math.max(sw, sh); c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  c.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}
