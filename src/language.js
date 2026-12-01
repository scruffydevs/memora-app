import { q } from './db.js';

// The language the patient speaks, as the speech-to-text service wants it. Telling the transcriber the language stops it guessing wrongly
// (a short English phrase heard as Russian) and is the biggest single help to accuracy. Unknown or unset: left to the service to detect.
const CODES = { english: 'en', hindi: 'hi', kannada: 'kn', tamil: 'ta', telugu: 'te', malayalam: 'ml', marathi: 'mr', bengali: 'bn', gujarati: 'gu', punjabi: 'pa', urdu: 'ur' };
export async function sttLanguage(patientId) {
  const forced = (process.env.ELEVENLABS_STT_LANGUAGE || '').trim().toLowerCase();
  if (forced) return forced === 'auto' ? null : forced;
  const lang = String((await q('SELECT language FROM patient_profiles WHERE patient_id=$1', [patientId])).rows[0]?.language || '').toLowerCase();
  const hit = Object.keys(CODES).find((k) => lang.includes(k));
  return hit ? CODES[hit] : 'en'; // most of the prototype's patients speak English; say so rather than let the service guess
}

// What the camera's microphone hears is noisy: stutters, a cough, the other person's half word. Keep a phrase only if it reads as speech.
export function cleanHeard(text, lang = 'en') {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (lang === 'en' && /[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF]/.test(t)) return ''; // another script when English was expected: a mis-hearing
  const words = t.split(/[\s,.!?]+/).filter(Boolean);
  const stutter = (w) => /^(\p{L})(-\1)+-?$/iu.test(w) || /^(\p{L}+)-\1/iu.test(w);
  const real = words.filter((w) => !stutter(w) && /\p{L}{2,}/u.test(w));
  if (real.length < 2 && t.length < 12) return ''; // "A-a-a-a-", "Hi", a single sound
  if (real.length < words.length / 2) return '';
  if (new Set(real.map((w) => w.toLowerCase())).size === 1 && real.length >= 3) return ''; // "hi hi hi"
  return t;
}
