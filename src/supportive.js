// The Voice Diary is always supportive and never contradicts the patient. This is the safety layer that makes that true,
// in four steps, each plain code so it can be tested:
//   1. RULES         a section of the answer prompt: validate the feeling, never correct, never deny
//   2. mismatch      does what they said take for granted something the records say is no longer so (a person who has passed away)?
//   3. comfortReply  if so, a warm reply that goes along with them and states nothing that contradicts them
//   4. scrub         whatever the model wrote is checked for correcting words before it is spoken; if it fails, a comforting reply is used
//   5. the caregiver is told quietly (a care log note), so the patient is never the one who is corrected
import { parseRelation } from '../shared/family.js';

export const RULES = [
  'You are speaking aloud with a person who has memory loss. Always be warm, calm and supportive.',
  'Never correct, contradict, argue with or test them. Never say they are wrong, have forgotten, or have already said something.',
  'Never mention death, illness, diagnosis or memory problems unless they bring it up first, and even then stay gentle and do not state facts that upset them.',
  'If they say something that does not match the context, go along with it kindly and acknowledge the feeling behind it. Ask them to tell you more about it.',
  'Use short, simple sentences. Keep the answer to two or three sentences. Never use lists.',
].join(' ');

const STOP = new Set(['the', 'and', 'with', 'for', 'dr', 'mr', 'mrs', 'ms']);
const firstName = (name) => String(name).split(/\s+/).find((p) => p.length > 2 && !STOP.has(p.toLowerCase())) || String(name);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Words that say the person is thought of as still here: coming, visiting, calling, where are they, are they well.
const PRESENT = /\b(coming|come|visit(?:s|ing)?|visited|call(?:s|ing)?|called|phone|where is|where's|where are|when (?:is|will|are)|will be|is (?:he|she|they)|are (?:he|she|they)|talk(?:ed|ing)? to|see(?:ing)? (?:him|her|them)|waiting|home|today|tomorrow|tonight|this evening|later|bring|brought)\b/i;

// People the records say have passed away, from the words of their relationship ("Husband, late").
export async function passedPeople(contacts) {
  return contacts.filter((c) => parseRelation(c.relationship || '', contacts, c.id).passed);
}

// Did they speak of a person who has passed away as if that person were here?
export function findMismatch(text, passed) {
  const t = String(text || '');
  if (!PRESENT.test(t)) return null;
  for (const c of passed) {
    if (new RegExp(`\\b(${[c.name, firstName(c.name)].map(esc).join('|')})\\b`, 'i').test(t)) return { kind: 'passed', name: c.name, first: firstName(c.name) };
  }
  return null;
}

// A reply that goes along with them. It says nothing that is untrue and nothing that contradicts.
export function comfortReply(m) {
  if (m?.kind === 'passed') return `${m.first} is very dear to you. Tell me about ${m.first}. What do you love most?`;
  return 'I am here with you. Tell me more about that.';
}

// Words that correct, deny or bring up loss. Matched on what the model wrote, so a slip never reaches the patient's ears.
const CORRECTING = [
  /\bactually\b/i, /\bthat(?:'s| is| isn't| is not)\b.{0,12}\b(?:not|wrong|incorrect|untrue|false|mistaken)\b/i, /\b(?:you(?:'re| are)|you were)\b.{0,10}\b(?:wrong|mistaken|confused|incorrect)\b/i,
  /\byou (?:forgot|forgotten|already|just) (?:told|said|asked|mentioned)/i, /\bi (?:already )?told you\b/i, /\bnot true\b/i, /\b(?:no|nope)[,.!]/i,
  /\bpassed away\b/i, /\bpassed on\b/i, /\b(?:he|she|they) (?:died|is dead|has died|are dead)\b/i, /\bdeceased\b/i, /\bno longer (?:with us|alive|here)\b/i,
  /\bdementia\b/i, /\balzheimer/i, /\bmemory (?:loss|problem|problems)\b/i, /\byou have (?:forgotten|lost)\b/i, /\bremember\?/i,
];
export function scrub(reply) {
  const bad = CORRECTING.find((re) => re.test(reply));
  return bad ? { ok: false, reason: String(bad).slice(1, 24) } : { ok: true };
}

// What the caregiver is told. Plain words, nothing that blames; the patient is never shown this.
export const careNote = (m, kind) => (kind === 'held_back'
  ? 'Voice diary: Memora held back a reply that could have sounded like a correction, and answered kindly instead. Worth a gentle check-in.'
  : `Voice diary: they spoke of ${m.name} as if ${m.first} is still here. Memora went along with it and was not corrected. Worth a gentle check-in.`);
