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

async function realTranscribe(buf, mime) {
  const form = new FormData();
  form.append('model_id', process.env.ELEVENLABS_STT_MODEL || 'scribe_v1');
  form.append('file', new Blob([buf], { type: mime || 'audio/webm' }), 'speech.webm');
  const res = await fetch(`${BASE}/speech-to-text`, { method: 'POST', headers: { 'xi-api-key': key() }, body: form, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`VOICE_STT ${res.status}`);
  return String((await res.json()).text || '').trim();
}

async function realSpeak(text) {
  const res = await fetch(`${BASE}/text-to-speech/${voiceId()}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': key(), 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_TTS_MODEL || 'eleven_multilingual_v2', voice_settings: voiceSettings() }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`VOICE_TTS ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

let impl = { transcribe: realTranscribe, speak: realSpeak };
export const transcribe = (buf, mime) => impl.transcribe(buf, mime);
export const speak = (text) => impl.speak(text);
export const _setVoiceForTests = (fake) => { impl = fake || { transcribe: realTranscribe, speak: realSpeak }; };

// Is what was said a question for Memora, or something to write down in the diary?
const ASKING = /^(who|what|when|where|why|which|how|did|do|does|can|could|is|are|was|were|will|would|should|tell me|remind me|have|has)\b/i;
export const isQuestion = (t) => /\?\s*$/.test(t) || ASKING.test(String(t).trim());

// An answer written for the page, made fit to be spoken: no citation tags, no stray symbols.
export const speakable = (t) => String(t).replace(/\s*\[[ME]\d+\]/g, '').replace(/[*_#`]/g, '').replace(/\s+/g, ' ').trim();
