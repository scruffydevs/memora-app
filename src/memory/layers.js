// Memora Core: the two layers of what Memora holds about a person.
//   Patient file  raw data: what the family and the team recorded (profile, history, health, preferences, contacts, medicines).
//                 The engine turns it into short statements so an assistant can use it, but it is not something Memora learned.
//   Memory        what Memora learned from it or from what people said: statements read from a diary entry, a care log,
//                 a log arena note, or added by hand with a reason.
// The rule is about where a statement came from: if every source is the patient file, it is patient file data. Anything
// that has even one other source (a diary entry that agrees with the file, say) is a memory.

export const layerOf = (sources) => (Array.isArray(sources) && sources.length > 0 && sources.every((s) => s.table === 'profile') ? 'file' : 'memory');

// How each patient file statement is named and grouped when it is shown as data. `many` fields are lists of tags.
export const FILE_FIELDS = {
  preferred_name: { label: 'Name they go by', section: 'Identity' },
  age_band: { label: 'Age', section: 'Identity' },
  language: { label: 'Languages', section: 'Identity' },
  background: { label: 'Background', section: 'History' },
  routine: { label: 'A usual day', section: 'History' },
  communication: { label: 'How to talk with them', section: 'Communication' },
  condition: { label: 'Conditions', section: 'Health' },
  allergy: { label: 'Allergies', section: 'Health' },
  emergency_contact: { label: 'Emergency contact', section: 'Health' },
  clinician: { label: 'Clinician', section: 'Health' },
  trait: { label: 'How they are described', section: 'Character', many: true },
  likes: { label: 'Likes', section: 'Preferences', many: true },
  dislikes: { label: 'Dislikes', section: 'Preferences', many: true },
  calming: { label: 'What helps them settle', section: 'Preferences', many: true },
  trigger: { label: 'What upsets them', section: 'Preferences', many: true },
};
