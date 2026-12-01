// On-device face marking. A small face detector (MediaPipe BlazeFace) runs in the page, so the camera picture never leaves the phone just to
// draw a box. Each face is followed from frame to frame and given a number, so one person standing there is one face, not twenty.
// Only when a new face has stayed in view for a moment is a small crop of it handed on (for recognition); the rest is thrown away.
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';

const BASE = import.meta.env.BASE_URL || '/';
let detector;

export function loadDetector() {
  detector ||= (async () => {
    const fileset = await FilesetResolver.forVisionTasks(`${BASE}mediapipe/wasm`);
    const make = (delegate) => FaceDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: `${BASE}mediapipe/blaze_face_short_range.tflite`, delegate }, runningMode: 'VIDEO', minDetectionConfidence: 0.6 });
    try { return await make('GPU'); } catch { return make('CPU'); } // the graphics chip when the phone allows it, the processor otherwise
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
export async function detectFaces(video, now) {
  const d = await loadDetector();
  if (!video.videoWidth || video.readyState < 2) return [];
  const res = d.detectForVideo(video, now);
  return (res.detections || []).map((x) => ({ x: x.boundingBox.originX, y: x.boundingBox.originY, w: x.boundingBox.width, h: x.boundingBox.height }));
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
