// Memora Core: the one facade the rest of the app calls. Nothing outside src/memory/ writes the memory tables.
import { q } from '../db.js';
import { addMemory, supersedeMemory, retractMemory, retractBySource, history, confirmCandidate, rejectCandidate, addFeedback, touchUsed } from './store.js';
import { search, listCandidates } from './retrieve.js';
import { deriveProfile, deriveObservation, deriveCareLog, rebuild } from './derive.js';
import { ingestText } from './ingest.js';
import { context, todaySummary } from './context.js';
import { MemoryError } from './model.js';
import { callOpenRouter, openRouterEnabled } from '../llm.js';
import { record } from '../activity.js';
import { syncAcquaintances } from '../acquaintances.js';
import { syncReminders } from '../reminders.js';

export const enabled = () => process.env.MEMORY_ENGINE !== 'off';

// Derivation after a save must never block the save itself: log the problem and carry on. `rebuild` can repair it.
const safely = async (label, fn) => { if (!enabled()) return null; try { return await fn(); } catch (e) { console.error(`memory engine (${label}):`, e); return null; } };

// The model that reads diary text. None when the AI service is not set up: the diary still saves, nothing is read from it.
const defaultModel = () => (openRouterEnabled() ? (messages) => callOpenRouter(messages, { maxTokens: 800 }) : null);
let modelFn = defaultModel;
// null switches the model off for the test; undefined puts the real one back.
export const _setModelForTests = (fn) => { modelFn = fn === undefined ? defaultModel : () => fn; };

export const engine = {
  enabled,
  search,
  history,
  rebuild,
  // a person adds a memory by hand: a stated reason is mandatory, it becomes the source
  add: ({ patientId, kind, predicate, text, tier, reason, subjectType, subjectId }, actor) =>
    addMemory({ patientId, kind, predicate, text, tier, subjectType, subjectId, confidence: 1, createdBy: actor,
      sources: [{ table: 'manual', id: null, tier: tier == null ? 1 : Number(tier), note: reason }] }),
  edit: (id, changes, actor) => supersedeMemory(id, changes, actor),
  retract: (id, actor) => retractMemory(id, actor),
  retractBySource: (table, id, actor) => safely('retract', () => retractBySource(table, id, actor)),
  onProfileSaved: (patientId, actor) => safely('profile', () => deriveProfile(patientId, actor)),
  onObservationSaved: (id, actor) => safely('observation', () => deriveObservation(id, actor)),
  onCareLogSaved: (id, actor) => safely('care log', () => deriveCareLog(id, actor)),

  // ---- milestone 2: the adaptive layer ----
  context,
  todaySummary,
  candidates: listCandidates,
  confirm: confirmCandidate,
  reject: rejectCandidate,
  feedback: addFeedback,
  touchUsed,
  // Read one diary entry into memories. A patient's words become candidates; a caregiver's become memories.
  ingestEntry: async (entryId, { speaker = 'caregiver', actor = 'diary reader' } = {}) => {
    const entry = (await q('SELECT id, patient_id, text, tier FROM entries WHERE id=$1', [entryId])).rows[0];
    if (!entry) throw new MemoryError('not_found', 404);
    const out = await ingestText(entry.patient_id, { text: entry.text, speaker, entry: { id: entry.id, tier: entry.tier }, actor }, { callModel: modelFn() });
    const parts = [out.added && `${out.added} added`, out.candidates && `${out.candidates} waiting for review`, out.reinforced && `${out.reinforced} strengthened`, out.duplicates && `${out.duplicates} already known`].filter(Boolean);
    record('memory', entry.patient_id, out.skipped ? `Diary entry saved; not read (${out.skipped.replace(/_/g, ' ')})` : `Diary entry read: ${parts.join(', ') || 'nothing worth keeping'}`);
    await syncAcquaintances(entry.patient_id).catch(() => {}); // a name in this line, or in what was learned from it, joins the people web at once
    await syncReminders(entry.patient_id).catch(() => {}); // where they left something, or something to remember, joins the Remind tab at once
    return { entryId: entry.id, patientId: entry.patient_id, ...out };
  },
  onEntrySaved: (entryId, speaker) => safely('diary entry', () => engine.ingestEntry(entryId, { speaker })),
};

export { MemoryError };
