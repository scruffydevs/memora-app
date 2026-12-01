// The demo patient for the live video: a believable sample person with a family, a carer, a neighbour, places and a few diary lines,
// voice switched on and recall practice set to a short wait so it plays well on stage. Everything here is invented sample data.
// Running it again deletes the previous demo patient and builds a fresh one, so the demo always starts clean.
import { q } from './db.js';
import { hashPassword, newPatientCode, audit } from './auth.js';
import { saveProfile } from './routes/caregiver.js';
import { saveSettings } from './recall.js';

export const DEMO_PIN = '246810';
const PEOPLE = [
  ['Raghav Rao', 'Husband, late', null, 'close', 'Taught maths at the same school and sang in the evenings'],
  ['Meera', 'Daughter', null, 'close', 'Visits on Sundays and brings filter coffee'],
  ['Karthik', "Meera's husband", null, 'close', 'Drives Meera to visit'],
  ['Aarav', "Meera's son", null, 'close', 'Shows her photos on his phone'],
  ['Gopal', 'Brother', null, 'close', 'Lives in Mysuru and visits at festivals'],
  ['Sushila Bai', 'Neighbour', null, 'other', 'Brings jasmine flowers on Fridays and sits with her in the garden'],
  ['Sunita', 'Home carer', 'Morning carer, 8 to 2', 'carer', 'Knows she likes tea at four'],
  ['Dr Rao', 'Neurologist', 'Reviews her medicines every three months', 'carer', ''],
];

export async function seedVoiceDemo(user) {
  for (const old of (await q("SELECT id FROM patients WHERE is_demo AND name='Lakshmi Devi'")).rows) await q('DELETE FROM patients WHERE id=$1', [old.id]); // a clean start every time
  const code = newPatientCode();
  const p = (await q("INSERT INTO patients (name, patient_code, created_by, is_demo) VALUES ('Lakshmi Devi',$1,$2,TRUE) RETURNING id, name, patient_code", [code, user.id])).rows[0];
  const id = p.id;
  await saveProfile(id, {
    preferred_name: 'Lakshmi', language: 'Kannada, English', age_band: '70s', background: 'Retired school teacher in Mysuru. Loved teaching maths.',
    traits: ['gentle', 'proud of her garden'], likes: ['old Kannada film songs', 'jasmine flowers', 'tea at four'], dislikes: ['loud noise'], calming: ['soft music', 'sitting in the garden'],
    triggers: ['being rushed', 'crowds'], communication: 'Short sentences, a calm voice, her name first.', routine: 'Wakes at 6. Tea at four. Prayers every morning.', consent_photos: true, consent_caregiver_view: true,
  }, user.name);
  for (const [name, relationship, designation, circle, mention] of PEOPLE) {
    await q("INSERT INTO contacts (patient_id, name, relationship, designation, circle, mention, consent_noted, source) VALUES ($1,$2,$3,$4,$5,$6,TRUE,'manual')", [id, name, relationship, designation, circle, mention]);
  }
  for (const label of ['Home', 'The garden', 'The temple']) await q('INSERT INTO places (patient_id, label) VALUES ($1,$2)', [id, label]);
  await q("INSERT INTO medicines (patient_id, name, dose, schedule) VALUES ($1,'Donepezil','5 mg','Evening')", [id]);
  for (const text of ['Meera brought filter coffee on Sunday and they listened to old film songs together.', 'Sushila Bai sat with her in the garden and the jasmine was in flower.', 'Today I met a new person. His name is Rohan. He is my friend.', 'Rohan has a girlfriend named Meghana.', 'I left my spectacles on the kitchen table.', 'Okay, just, just remember till, uh, 64th page I read.']) {
    await q("INSERT INTO entries (patient_id, ts, text, source, tier) VALUES ($1, now() - interval '2 days', $2, 'typed', 1)", [id, text]);
  }
  await q(`INSERT INTO patient_intake (patient_id, answers, step, updated_by) VALUES ($1,$2,0,$3)
           ON CONFLICT (patient_id) DO UPDATE SET answers=EXCLUDED.answers`, [id, JSON.stringify({ 'about.name': 'Lakshmi Devi', 'consent.voice': true, 'consent.camera': true, 'consent.caregiver_view': true }), user.name]);
  await saveSettings(id, { enabled: true, wait_seconds: 6, max_levels: 4, daily_limit: 10 }, user.name);
  const hash = await hashPassword(DEMO_PIN);
  await q(`INSERT INTO users (email, name, password_hash, role, patient_id, pin_set_at) VALUES ($1,$2,$3,'patient',$4, now())`, [`${code.toLowerCase()}@patients.invalid`, p.name, hash, id]);
  await audit(user.id, 'demo_patient_created', id, code);
  return { id, name: p.name, patient_code: code, pin: DEMO_PIN };
}
