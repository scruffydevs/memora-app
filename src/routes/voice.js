import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { requireTeamOrPatient, requireAdmin, rateLimit, audit } from '../auth.js';
import { getSettings, saveSettings, nudgeNow, recallTurn } from '../recall.js';
import { PRESETS, MODELS, getVoiceSettings, saveVoiceSettings, resetVoiceSettings, speakOptions } from '../voiceSettings.js';
import { record } from '../activity.js';
import { engine } from '../memory/engine.js';
import { answerQuestion } from '../ask.js';
import { voiceEnabled, transcribe, speak, isQuestion, speakable, libraryVoices, liveToken } from '../voice.js';
import { ensureKnowledge } from '../knowledge.js';
import { whereIs } from '../reminders.js';
import { sttLanguage } from '../language.js';
import { careNote, comfortReply, findMismatch, passedPeople, scrub } from '../supportive.js';

const clipT = (t) => (String(t).length > 90 ? String(t).slice(0, 89) + '…' : String(t));
const r = Router(); // a patient reaches only their own record (guardPatient on /patients/:id)
const WAKE = /^\W*(?:(?:hey|hi|hello|ok|okay)\W+)?(?:memora|memorah|memoria|mamora|mimora)\b/i; // "Memora", "Hey Memora": its name, at the start
const AUDIO = /^data:(audio\/[a-z0-9.+-]+)(?:;codecs=[a-z0-9.,+-]+)?;base64,([A-Za-z0-9+/=]+)$/i;

// The patient agreed to voice when the team switched it on in onboarding (Sharing and consent). Audio and the spoken
// reply go to a speech service, so nothing is sent without it.
const consented = async (id) => {
  const row = (await q('SELECT answers FROM patient_intake WHERE patient_id=$1', [id])).rows[0];
  return row?.answers?.['consent.voice'] === true;
};

// Say a reply aloud and keep a receipt of what left the vault. If the speech service fails, the words still come back to be read.
async function say(id, reply, audioBytes, live = false) {
  let audio = null;
  try { audio = `data:audio/mpeg;base64,${(await speak(reply, speakOptions(await getVoiceSettings(id)))).toString('base64')}`; } catch { /* the words still come back */ }
  await q('INSERT INTO receipts (patient_id, question, masked_count, provider, outbound, dry_run) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, 'Voice diary turn', 0, 'elevenlabs (synthetic or volunteer data only)',
      `${live ? 'Audio streamed live from the phone to be transcribed' : audioBytes ? `${Math.round(audioBytes / 1024)} KB of spoken audio` : 'typed words'} sent to be transcribed, and the ${reply.length}-character reply sent to be spoken. Audio cannot be masked, so this runs only with the patient's agreement.`, false]);
  return audio;
}

r.get('/patients/:id/voice/status', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const p = (await q('SELECT id FROM patients WHERE id=$1', [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'not_found' });
  const name = (await q('SELECT preferred_name FROM patient_profiles WHERE patient_id=$1', [id])).rows[0]?.preferred_name || null;
  res.json({ available: voiceEnabled(), consent: await consented(id), language: await sttLanguage(id), name, team_text: req.user.role === 'admin' });
}));

// One spoken turn: hear it, then either answer it from what Memora knows or write it in the diary, and say the reply aloud.
// Body: { audio: "data:audio/webm;base64,..." } (or { text } where there is no microphone).
r.post('/patients/:id/voice/turn', requireTeamOrPatient, rateLimit((req) => `voice|${req.user.id}`, { max: 30, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const textOnly = !voiceEnabled() && req.user.role === 'admin' && typeof req.body?.text === 'string'; // the team can run the demo by typing when speech is unavailable
  if (!voiceEnabled() && !textOnly) return res.status(503).json({ error: 'voice_not_available' });
  if (!(await consented(id))) return res.status(403).json({ error: 'voice_consent_required' });

  let heard = '';
  let audioBytes = 0;
  if (typeof req.body?.audio === 'string') {
    const m = AUDIO.exec(req.body.audio);
    if (!m) return res.status(400).json({ error: 'audio_required' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 2_000_000) return res.status(413).json({ error: 'too_large' });
    audioBytes = buf.length;
    try { heard = await transcribe(buf, m[1], { language: await sttLanguage(id) }); } catch { return res.status(422).json({ error: 'could_not_hear' }); }
  } else if (typeof req.body?.text === 'string') heard = req.body.text.trim().slice(0, 1000);
  else return res.status(400).json({ error: 'audio_required' });

  // Hands-free mode: while it is asleep it only answers to its name. Anything said without "Memora" is dropped at once, not saved and not answered.
  let wakeAck = false;
  if (req.body?.wake === true && heard) {
    const w = WAKE.exec(heard);
    if (!w) return res.json({ ignored: true });
    heard = heard.slice(w[0].length).replace(/^[\s,.!?-]+/, '').trim();
    wakeAck = !heard;
  }

  // Always supportive: if they speak of someone who has passed away as if they were here, go along with it, write nothing down
  // as fact, and tell the caregiver quietly. They are never corrected.
  const contacts = (await q('SELECT id, name, relationship FROM contacts WHERE patient_id=$1', [id])).rows;
  const mismatch = heard ? findMismatch(heard, await passedPeople(contacts)) : null;
  const tellCaregiver = (text) => q("INSERT INTO care_logs (patient_id, kind, text, logged_by) VALUES ($1,'note',$2,'Voice diary')", [id, text]);

  // Recall practice: if they are trying to remember someone, encourage and wait. Nudges follow the team's waiting time, never sooner.
  const rc = heard ? await recallTurn(id, heard) : null;
  const loc = heard && !rc && !mismatch ? await whereIs(id, heard) : null;

  let kind = 'unclear'; let reply; let cited = null; let recall = null; const trace = [heard ? `Heard: "${clipT(heard)}"` : 'Heard nothing clear'];
  if (wakeAck) { kind = 'awake'; reply = 'Yes, I am here. What would you like to ask or tell me?'; trace.push('Heard its name: awake and listening'); }
  else if (!heard) reply = 'I did not catch that. Could you say it again?';
  else if (rc) { kind = rc.kind; reply = rc.reply; recall = rc.recall; trace.push(...(rc.trace || [])); }
  else if (mismatch) { kind = 'comfort'; reply = comfortReply(mismatch); await tellCaregiver(careNote(mismatch)); trace.push(`Spoke of ${mismatch.name} as if still here: Memora goes along, states no loss, writes nothing down as fact`, 'A quiet note was written for the caregiver; the patient is not corrected'); }
  else if (loc) { // "where did I leave my glasses?": answered from what they said, or what the glasses saw
    kind = 'where';
    reply = loc.found ? loc.said : `I do not know where your ${loc.item} is yet. Tell me when you put it down and I will remember.`;
    trace.push(loc.found ? `Asked where something is: found in the Remind tab (${loc.source_kind === 'glasses' ? 'seen by the glasses' : 'they said so'} ${loc.ago})` : `Asked where their ${loc.item} is: nothing noted about it yet`);
  } else if (isQuestion(heard)) {
    kind = 'question';
    const out = await answerQuestion({ patientId: id, question: heard, supportive: true });
    cited = out.used || null;
    trace.push(`A question: answered from ${cited?.memories?.length || 0} memories, ${cited?.people?.length || 0} people and ${cited?.entries?.length || 0} diary lines (Tier 0 never used; names masked before the model)`);
    reply = out.answer && !/^I don.?t know/i.test(out.answer) ? speakable(out.answer) : 'I am not sure about that yet. I will ask your family to tell me more.';
    if (!scrub(reply).ok) { reply = comfortReply(null); await tellCaregiver(careNote(null, 'held_back')); trace.push('The reply could have sounded like a correction: held back and replaced with a kind one'); } else trace.push('Reply checked: nothing that corrects, denies or upsets'); // never let a correction reach their ears
  } else { // something they want remembered: it goes in the diary as their own words, and waits for a caregiver to confirm what is learned from it
    kind = 'note';
    const row = (await q("INSERT INTO entries (patient_id, ts, text, source, tier) VALUES ($1, now(), $2, 'voice', 1) RETURNING id", [id, heard])).rows[0];
    const contacts = (await q('SELECT id, name FROM contacts WHERE patient_id=$1', [id])).rows;
    for (const c of contacts) {
      const first = c.name.split(/\s+/).find((p) => p.length > 2 && !/^(dr|mr|mrs|ms)\.?$/i.test(p));
      const alts = [c.name, first].filter(Boolean).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      if (new RegExp(`\\b(${alts})\\b`, 'i').test(heard)) await q('INSERT INTO entry_contacts (entry_id, contact_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [row.id, c.id]);
    }
    void engine.onEntrySaved(row.id, 'patient');
    reply = 'Thank you. I have written that down.';
    trace.push('Something to remember: written in the diary as their own words; a caregiver confirms what is learned from it');
  }

  // questions and answers are kept apart from the notes a patient asks Memora to remember (those go in the diary)
  if ((kind === 'question' || kind === 'where') && heard) await q('INSERT INTO voice_turns (patient_id, kind, heard, reply) VALUES ($1,$2,$3,$4)', [id, kind, heard.slice(0, 500), reply.slice(0, 1200)]);
  const audio = textOnly ? null : await say(id, reply, audioBytes, req.body?.live === true);
  record('voice', id, kind === 'recall' || kind === 'nudge' || kind === 'recalled' ? 'Recall practice: a spoken turn' : kind === 'comfort' ? 'A spoken turn was answered with comfort; the caregiver was told' : kind === 'question' ? 'A spoken question was answered' : kind === 'note' ? 'A spoken diary note was saved' : 'Speech was not clear');
  void ensureKnowledge(id).catch(() => {}); // what was just said may have changed what Memora knows
  res.json({ heard, kind, reply, audio, cited, recall, ...(req.user.role === 'admin' ? { trace } : {}) });
}));

// Live words: a single-use token for the phone to open its own live transcription connection, so the patient's words appear as they speak.
// The phone falls back to the recorded clip if this is not available.
r.post('/patients/:id/voice/live-token', requireTeamOrPatient, rateLimit((req) => `livetoken|${req.user.id}`, { max: 20, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!voiceEnabled()) return res.status(503).json({ error: 'voice_not_available' });
  if (!(await consented(id))) return res.status(403).json({ error: 'voice_consent_required' });
  try { res.json({ token: await liveToken() }); } catch { res.status(422).json({ error: 'live_unavailable' }); }
}));

// A nudge the phone asks for once the waiting time has passed with no answer. The server holds the clock and the rules,
// so a phone that asks too early gets nothing: Memora never nudges before the team's waiting time.
r.post('/patients/:id/voice/nudge', requireTeamOrPatient, rateLimit((req) => `nudge|${req.user.id}`, { max: 20, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const textOnly = !voiceEnabled() && req.user.role === 'admin';
  if (!voiceEnabled() && !textOnly) return res.status(503).json({ error: 'voice_not_available' });
  if (!(await consented(id))) return res.status(403).json({ error: 'voice_consent_required' });
  const n = await nudgeNow(id);
  if (!n.ok) return res.status(n.error === 'too_soon' ? 409 : 404).json({ error: n.error, remaining: n.remaining ?? null });
  const audio = textOnly ? null : await say(id, n.reply, 0);
  record('voice', id, 'Recall practice: a gentle nudge was given after the waiting time');
  res.json({ kind: 'nudge', reply: n.reply, audio, recall: { active: !n.done, wait_seconds: n.wait_seconds ?? null }, ...(req.user.role === 'admin' ? { trace: [`The waiting time passed with no answer: nudge level ${n.level ?? '-'} given${n.done ? ' (the last allowed)' : ''}`, ...(n.moment ? [`Level 2 quotes a recent moment from a ${n.moment.kind} (#${n.moment.id}), with the name taken out`] : [])] } : {}) });
}));

// How the voice sounds. The team and a connected caregiver can change all of it; the patient only the voice (from the short list) and the pace.
r.get('/patients/:id/voice-settings', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  const patient = req.user.role === 'patient';
  res.json({ settings: await getVoiceSettings(id), presets: PRESETS, models: patient ? [] : MODELS, library: patient ? null : await libraryVoices(), level: patient ? 'patient' : 'full', speech_available: voiceEnabled() });
}));
r.put('/patients/:id/voice-settings', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  const out = await saveVoiceSettings(id, req.body || {}, req.user.role, req.user.name);
  record('voice', id, 'The voice settings were changed');
  res.json(out);
}));
r.delete('/patients/:id/voice-settings', wrap(async (req, res) => {
  if (req.user.role === 'patient') return res.status(403).json({ error: 'read_only' });
  await resetVoiceSettings(Number(req.params.id)); res.status(204).end();
}));
// Hear a voice before keeping it: a fixed, friendly sentence spoken with the settings given (nothing about the patient is sent).
r.post('/patients/:id/voice-settings/preview', rateLimit((req) => `preview|${req.user.id}`, { max: 12, windowMs: 60 * 1000 }), wrap(async (req, res) => {
  if (!voiceEnabled()) return res.status(503).json({ error: 'voice_not_available' });
  const id = Number(req.params.id);
  const cur = await getVoiceSettings(id);
  const b = req.body || {};
  const pick = (k, lo, hi) => (Number.isFinite(Number(b[k])) ? Math.min(hi, Math.max(lo, Number(b[k]))) : cur[k]);
  const o = { voice_id: /^[A-Za-z0-9]{10,40}$/.test(b.voice_id || '') ? b.voice_id : cur.voice_id, speed: pick('speed', 0.7, 1.2), model_id: MODELS.some((m) => m.id === b.model_id) && req.user.role !== 'patient' ? b.model_id : cur.model_id,
    stability: req.user.role === 'patient' ? cur.stability : pick('stability', 0, 1), similarity: req.user.role === 'patient' ? cur.similarity : pick('similarity', 0, 1) };
  try { res.json({ audio: `data:audio/mpeg;base64,${(await speak('Hello, I am here with you. Take your time, there is no hurry.', o)).toString('base64')}` }); }
  catch { res.status(422).json({ error: 'preview_failed' }); }
}));

// What the team has set for recall practice. The team changes it; the patient and the team can read it.
r.get('/patients/:id/recall-settings', requireTeamOrPatient, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  res.json(await getSettings(id));
}));
r.put('/patients/:id/recall-settings', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!(await q('SELECT 1 FROM patients WHERE id=$1', [id])).rows.length) return res.status(404).json({ error: 'not_found' });
  const out = await saveSettings(id, req.body || {}, req.user.name);
  await audit(req.user.id, 'recall_settings_changed', id, `wait ${out.wait_seconds}s, up to ${out.max_levels} levels`);
  res.json(out);
}));

export default r;
