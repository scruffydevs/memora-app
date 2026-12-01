// The live camera view: who has just come into view? This stands in for the smart glasses (the Meta glasses integration comes later and
// will call the same endpoint with its own camera frames). Today a phone camera supplies the frames.
//   - only people who agreed (contact consent) and have a stored photo can ever be matched
//   - the model is shown the reference photos labelled with numbers, never names, and the camera frame; it answers with a number or none
//   - nothing is stored from the frame; a receipt records that a picture was sent
//   - PROTOTYPE: an AI model comparing photos is unverified and not a safety system. Sample or volunteer data only.
import { q } from './db.js';
import { decrypt } from './crypto.js';
import { callOpenRouter, openRouterModel } from './llm.js';

let model = callOpenRouter;
export const _setVisionModelForTests = (fn) => { model = fn || callOpenRouter; };
export const MIN_CONFIDENCE = 0.75;

const SYSTEM = [
  'You compare a camera frame with a few reference photos of people the patient knows.',
  'Each reference photo is labelled with a number. Decide whether the person clearly visible in the camera frame is one of them.',
  'Be careful: answer null unless you are quite sure it is the same person. A different person, no person, or a blurry frame is null.',
  'Never guess. Never describe the person. Reply with one JSON object and nothing else: {"match": number or null, "confidence": number from 0 to 1}.',
].join(' ');

// People who can be recognised: they agreed, and a photo is stored.
export async function enrolled(id, limit = 8) {
  const rows = (await q(`SELECT c.id, p.mime, p.iv, p.data FROM contacts c JOIN photos p ON p.contact_id=c.id
                          WHERE c.patient_id=$1 AND c.consent_noted ORDER BY c.id LIMIT $2`, [id, limit])).rows;
  return rows.map((r) => ({ id: r.id, url: `data:${r.mime};base64,${decrypt(r.iv, r.data).toString('base64')}` }));
}

// Returns { contactId, confidence } or { contactId: null }.
export async function whoIsInView(id, frameUrl, people) {
  const content = [{ type: 'text', text: 'Reference photos:' }];
  for (const p of people) content.push({ type: 'text', text: `Person ${p.id}:` }, { type: 'image_url', image_url: { url: p.url } });
  content.push({ type: 'text', text: 'Camera frame:' }, { type: 'image_url', image_url: { url: frameUrl } });
  const raw = await model([{ role: 'system', content: SYSTEM }, { role: 'user', content }], { maxTokens: 120 });
  await q('INSERT INTO receipts (patient_id, question, masked_count, provider, outbound, dry_run) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, 'Live camera view: who is in view', 0, `openrouter ${openRouterModel()} (sample data only)`, `One camera frame and ${people.length} reference photo(s) sent as images, labelled by number, no names. A picture cannot be masked, so this runs only with the patient's and each person's agreement. Nothing from the frame is stored.`, false]);
  let out; try { out = JSON.parse(raw); } catch { return { contactId: null, confidence: 0 }; }
  const match = Number(out?.match); const confidence = Number(out?.confidence) || 0;
  if (!Number.isInteger(match) || !people.some((p) => p.id === match) || confidence < MIN_CONFIDENCE) return { contactId: null, confidence };
  return { contactId: match, confidence };
}
