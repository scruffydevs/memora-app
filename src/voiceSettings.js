// How the voice sounds for one patient. Anything not set falls back to the server default (a soft, warm voice).
import { q } from './db.js';

// A short list of calm premade ElevenLabs voices to choose from, shown even when the live library cannot be read.
export const PRESETS = [
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', note: 'soft and warm (the default)' },
  { id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda', note: 'warm and friendly' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily', note: 'gentle, British' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice', note: 'clear and calm, British' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', note: 'steady, deep, British' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', note: 'warm storyteller, British' },
];
export const MODELS = [
  { id: 'eleven_multilingual_v2', name: 'Smooth and natural, many languages (default)' },
  { id: 'eleven_turbo_v2_5', name: 'Faster replies, many languages' },
  { id: 'eleven_flash_v2_5', name: 'Fastest replies' },
];
export const DEFAULT_SETTINGS = { voice_id: PRESETS[0].id, voice_name: PRESETS[0].name, speed: 0.9, stability: 0.78, similarity: 0.8, model_id: MODELS[0].id };
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n)) * 100) / 100 : undefined; };

export async function getVoiceSettings(id) {
  const row = (await q('SELECT voice_id, voice_name, speed, stability, similarity, model_id, updated_by, updated_at FROM voice_settings WHERE patient_id=$1', [id])).rows[0];
  const pick = (k) => (row && row[k] != null ? (['speed', 'stability', 'similarity'].includes(k) ? Number(row[k]) : row[k]) : DEFAULT_SETTINGS[k]);
  return { voice_id: pick('voice_id'), voice_name: pick('voice_name'), speed: pick('speed'), stability: pick('stability'), similarity: pick('similarity'), model_id: pick('model_id'), custom: Boolean(row), updated_by: row?.updated_by ?? null, updated_at: row?.updated_at ?? null };
}

// What to pass to the speech service for this patient.
export const speakOptions = (s) => ({ voice_id: s.voice_id, speed: s.speed, stability: s.stability, similarity: s.similarity, model_id: s.model_id });

// `role` limits what can change: the patient only the voice (from the short list) and the pace.
export async function saveVoiceSettings(id, b, role, by) {
  const cur = await getVoiceSettings(id);
  const next = { ...cur };
  if (typeof b.voice_id === 'string' && /^[A-Za-z0-9]{10,40}$/.test(b.voice_id)) {
    const preset = PRESETS.find((p) => p.id === b.voice_id);
    if (role !== 'patient' || preset) { next.voice_id = b.voice_id; next.voice_name = preset ? preset.name : String(b.voice_name || 'Custom voice').slice(0, 60); }
  }
  const sp = num(b.speed, 0.7, 1.2); if (sp !== undefined) next.speed = sp;
  if (role !== 'patient') {
    const st = num(b.stability, 0, 1); if (st !== undefined) next.stability = st;
    const si = num(b.similarity, 0, 1); if (si !== undefined) next.similarity = si;
    if (MODELS.some((m) => m.id === b.model_id)) next.model_id = b.model_id;
  }
  await q(`INSERT INTO voice_settings (patient_id, voice_id, voice_name, speed, stability, similarity, model_id, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
           ON CONFLICT (patient_id) DO UPDATE SET voice_id=EXCLUDED.voice_id, voice_name=EXCLUDED.voice_name, speed=EXCLUDED.speed, stability=EXCLUDED.stability, similarity=EXCLUDED.similarity, model_id=EXCLUDED.model_id, updated_by=EXCLUDED.updated_by, updated_at=now()`,
  [id, next.voice_id, next.voice_name, next.speed, next.stability, next.similarity, next.model_id, by]);
  return getVoiceSettings(id);
}
export const resetVoiceSettings = (id) => q('DELETE FROM voice_settings WHERE patient_id=$1', [id]);
