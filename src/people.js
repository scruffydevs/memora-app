// The family web places people by their relationship words. What is known about each person (the note the team wrote:
// what to mention, what they do) is read from the people records and attached here, for the answers, recall practice and the store.
export const withFacts = (people, contacts) => people.map((p) => {
  const c = p.contactId != null ? contacts.find((x) => x.id === p.contactId) : null;
  const facts = [c?.mention, c?.designation].map((t) => String(t || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return facts.length ? { ...p, facts: [...new Set(facts)].slice(0, 6) } : p;
});
