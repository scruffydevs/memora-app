// Voice for the patient's Diary: speech to text and text to speech through ElevenLabs.
// The key stays on the server (ELEVENLABS_API_KEY); the phone never sees it. VOICE_AI=off switches voice off.
// PROTOTYPE: synthetic or volunteer data only. Audio and the spoken reply leave the vault, so the patient must have agreed first.
const BASE = 'https://api.elevenlabs.io/v1';
const key = () => process.env.ELEVENLABS_API_KEY;
export const voiceEnabled = () => Boolean(key()) && process.env.VOICE_AI !== 'off';
// A soft, warm, unhurried premade voice (Sarah). Any voice from the ElevenLabs library can be used: set ELEVENLABS_VOICE_ID.
const voiceId = () => process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL';
// Settled and gentle: steady (high stability), natural rather than dramatic (no extra style), a little slower than usual.
const voiceSettings = () => ({ stability: 0.78, similarity_boost: 0.8, style: 0, use_speaker_boost: true, speed: Number(process.env.ELEVENLABS_SPEED) || 0.9 });

async function realTranscribe(buf, mime, o = {}) {
  const form = new FormData();
  form.append('model_id', process.env.ELEVENLABS_STT_MODEL || 'scribe_v1');
  if (o.language) form.append('language_code', o.language);
  form.append('file', new Blob([buf], { type: mime || 'audio/webm' }), 'speech.webm');
  const res = await fetch(`${BASE}/speech-to-text`, { method: 'POST', headers: { 'xi-api-key': key() }, body: form, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`VOICE_STT ${res.status}`);
  return String((await res.json()).text || '').trim();
}

async function realSpeak(text, o = {}) {
  const res = await fetch(`${BASE}/text-to-speech/${o.voice_id || voiceId()}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': key(), 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: o.model_id || process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2', voice_settings: { ...voiceSettings(), ...(o.speed != null ? { speed: o.speed } : {}), ...(o.stability != null ? { stability: o.stability } : {}), ...(o.similarity != null ? { similarity_boost: o.similarity } : {}) } }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`VOICE_TTS ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// A single-use token so the phone can open a live transcription connection to ElevenLabs without the key ever leaving the server. It works once and expires.
async function realLiveToken() {
  const res = await fetch(`${BASE}/single-use-token/realtime_scribe`, { method: 'POST', headers: { 'xi-api-key': key() }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`VOICE_TOKEN ${res.status}`);
  return String((await res.json()).token || '');
}

let impl = { transcribe: realTranscribe, speak: realSpeak, liveToken: realLiveToken };
export const transcribe = (buf, mime, opts) => impl.transcribe(buf, mime, opts);
export const speak = (text, opts) => impl.speak(text, opts);
export const liveToken = () => (impl.liveToken || realLiveToken)();
export const _setVoiceForTests = (fake) => { impl = fake || { transcribe: realTranscribe, speak: realSpeak, liveToken: realLiveToken }; };

// The voices the library offers right now (premade and the account's own), for choosing one. Cached for ten minutes.
let libCache = { at: 0, voices: null };
export async function libraryVoices() {
  if (!voiceEnabled()) return null;
  if (libCache.voices && Date.now() - libCache.at < 600000) return libCache.voices;
  try {
    const res = await fetch(`${BASE}/voices`, { headers: { 'xi-api-key': key() }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const voices = ((await res.json()).voices || []).slice(0, 60).map((v) => ({ id: v.voice_id, name: v.name, note: [v.labels?.gender, v.labels?.age, v.labels?.accent, v.labels?.descriptive || v.labels?.description].filter(Boolean).join(', ') || v.category || '' }));
    libCache = { at: Date.now(), voices }; return voices;
  } catch { return null; }
}

// Is what was said a question for Memora, or something to write down in the diary?
const ASKING = /^(who|what|when|where|why|which|how|did|do|does|can|could|is|are|was|were|will|would|should|tell me|remind me|have|has)\b/i;
export const isQuestion = (t) => /\?\s*$/.test(t) || ASKING.test(String(t).trim());

// An answer written for the page, made fit to be spoken: no citation tags, no stray symbols.
export const speakable = (t) => String(t).replace(/\s*\[[ME]\d+\]/g, '').replace(/[*_#`]/g, '').replace(/\s+/g, ' ').trim();
