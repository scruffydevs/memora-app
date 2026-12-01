// On-device face marking. A small face finder (face-api's tiny detector, about 190 KB) runs in the page, so the camera picture never leaves the
// phone just to draw a box. Each face is followed from frame to frame and given a number, so one person standing there is one face, not twenty.
// Only when a new face has stayed in view for a moment is a small crop of it handed on (for recognition); the rest is thrown away.
import { loadApi, loadNet } from './engine.js';

let detector; let opts;
const status = { state: 'idle', engine: null, error: null, looks: 0, last: 0, ms: 0, progress: null };
export const getStatus = () => ({ ...status });

export function loadDetector() {
  detector ||= (async () => {
    status.state = 'loading'; status.error = null;
    try {
      const api = await loadNet('tinyFaceDetector');
      opts = new api.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.4 });
      status.state = 'ready'; status.engine = 'on-device detector'; return api;
    } catch (e) { detector = undefined; status.state = 'error'; status.error = e.message; throw e; }
  })();
  return detector;
}

const iou = (a, b) => {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)); const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = x * y; return inter / (a.w * a.h + b.w * b.h - inter || 1);
};

// Follows faces between frames. A face is "steady" once it has been seen for a few frames in a row (so a flicker is not a person).
export function createTracker({ steadyFrames = 3, forgetMs = 2500 } = {}) {
  let tracks = []; let next = 1;
  return {
    update(boxes, now) {
      for (const t of tracks) t.matched = false;
      for (const b of boxes) {
        let best = null; let bestIou = 0.25;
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
export async function detectFaces(video) {
  const api = await loadDetector();
  if (!video.videoWidth || video.readyState < 2) return [];
  const t0 = performance.now();
  const found = await api.detectAllFaces(video, opts);
  const boxes = found.map((f) => ({ x: f.box.x, y: f.box.y, w: f.box.width, h: f.box.height }));
  status.looks += 1; status.last = boxes.length; status.ms = Math.round(performance.now() - t0);
  return boxes;
}

// A small JPEG (as a canvas) of one face with some margin, for recognition. Never the whole frame.
export function cropFaceCanvas(video, box, margin = 0.4, size = 224) {
  const mx = box.w * margin; const my = box.h * margin;
  const sx = Math.max(0, box.x - mx); const sy = Math.max(0, box.y - my);
  const sw = Math.min(video.videoWidth - sx, box.w + 2 * mx); const sh = Math.min(video.videoHeight - sy, box.h + 2 * my);
  const c = document.createElement('canvas'); const k = size / Math.max(sw, sh); c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  c.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
export const cropFace = (video, box, margin, size) => cropFaceCanvas(video, box, margin, size).toDataURL('image/jpeg', 0.7);

export { loadApi };
