// From what was read off a doctor's document to the onboarding answers. Pure functions, used by the web app
// (after the team has ticked what to keep) and by the tests.

const CONDITIONS = [
  [/diabet/i, 'Diabetes'], [/hypertens|blood pressure|\bbp\b/i, 'High blood pressure'], [/heart|cardiac|coronary/i, 'Heart disease'],
  [/stroke|\bcva\b/i, 'Stroke'], [/depress|anxiety/i, 'Depression or anxiety'], [/epilep|seizure/i, 'Epilepsy'],
  [/thyroid/i, 'Thyroid'], [/arthrit|\bpain\b/i, 'Arthritis or pain'],
];
const TYPES = [
  [/alzheimer/i, "Alzheimer's disease"], [/vascular/i, 'Vascular dementia'], [/mixed/i, 'Mixed dementia'], [/lewy/i, 'Lewy body dementia'],
  [/fronto/i, 'Frontotemporal dementia'], [/parkinson/i, "Parkinson's disease dementia"], [/mild cognitive|\bmci\b/i, 'Mild cognitive impairment'],
];

// "morning, night, after food"
export const scheduleText = (m) => [(m.when || []).length ? m.when.map((w) => (w === 'as needed' ? 'only if needed' : w)).join(', ') : null, m.food, m.instructions].filter(Boolean).join(', ');

// "Donepezil 5 mg (night); Amlodipine (morning)": the medicines as one line, kept in the onboarding answer for the portfolio.
export const medicinesSummary = (list) => list.map((m) => `${m.name}${m.dose ? ` ${m.dose}` : ''}${m.schedule ? ` (${m.schedule})` : ''}`).join('; ');

const addText = (cur, add) => {
  const have = String(cur || '').split(/;\s*|\n/).map((s) => s.trim().toLowerCase());
  const fresh = add.filter((t) => t && !have.includes(t.toLowerCase()));
  return fresh.length ? [cur, ...fresh].filter(Boolean).join('; ') : cur || '';
};

// Returns the answers to set, the medicines to add, and a plain list of what is being applied.
export function mapExtraction(ex, current = {}) {
  const answers = {}; const applied = [];
  if (ex.allergies?.length) { answers['health.allergies'] = addText(current['health.allergies'], ex.allergies.map((a) => a.text)); applied.push(`Allergies: ${ex.allergies.map((a) => a.text).join(', ')}`); }
  if (ex.conditions?.length) {
    const known = new Set(current['health.conditions'] || []); const other = [];
    for (const c of ex.conditions) { const hit = CONDITIONS.find(([re]) => re.test(c.text)); if (hit) known.add(hit[1]); else other.push(c.text); }
    if (known.size) answers['health.conditions'] = [...known];
    if (other.length) answers['health.other'] = addText(current['health.other'], other);
    applied.push(`Other conditions: ${ex.conditions.map((c) => c.text).join(', ')}`);
  }
  if (ex.diagnosis) {
    answers['diagnosis.status'] = 'Yes, diagnosed';
    answers['diagnosis.type'] = TYPES.find(([re]) => re.test(ex.diagnosis.type))?.[1] || 'Something else';
    if (ex.diagnosis.date) answers['diagnosis.diagnosed'] = ex.diagnosis.date;
    applied.push(`Diagnosis: ${ex.diagnosis.type}${ex.diagnosis.date ? ` (${ex.diagnosis.date})` : ''}`);
  }
  if (ex.doctor) {
    if (ex.doctor.name) answers['diagnosis.doctor'] = ex.doctor.name;
    if (ex.doctor.clinic) answers['diagnosis.clinic'] = ex.doctor.clinic;
    if (!current['diagnosis.by']) answers['diagnosis.by'] = [ex.doctor.name, ex.doctor.clinic].filter(Boolean).join(', ');
    applied.push(`Doctor: ${[ex.doctor.name, ex.doctor.clinic].filter(Boolean).join(', ')}`);
  }
  if (ex.tests?.length) { answers['diagnosis.tests'] = [current['diagnosis.tests'], ...ex.tests.map((t) => t.text)].filter(Boolean).join('\n'); applied.push(`Tests: ${ex.tests.map((t) => t.text).join('; ')}`); }
  const medicines = (ex.medicines || []).map((m) => ({ name: m.name, dose: m.dose || '', schedule: scheduleText(m) }));
  if (medicines.length) applied.push(`${medicines.length} medicine${medicines.length === 1 ? '' : 's'}`);
  return { answers, medicines, applied };
}
