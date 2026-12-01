-- The knowledge store: a structured, derived picture of one patient (people, places, themes, medicines, learned memories and the
-- links between them). It builds itself from the patient file, the people, the diary and the memory engine; nothing is typed
-- into it by hand and nothing in it is the source of truth. It is rebuilt when its sources change, and it never holds Tier 0.
CREATE TABLE IF NOT EXISTS kg_nodes (
  id         BIGSERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,            -- stable within a patient: person:12, place:3, theme:likes:tea, medicine:5, memory:40
  kind       TEXT NOT NULL CHECK (kind IN ('patient','person','place','theme','medicine','memory')),
  label      TEXT NOT NULL,
  attrs      JSONB NOT NULL DEFAULT '{}',
  source     TEXT NOT NULL,            -- where it came from: contacts, places, profile, medicines, memories
  UNIQUE (patient_id, key)
);
CREATE TABLE IF NOT EXISTS kg_edges (
  id         BIGSERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  target_key TEXT NOT NULL,
  type       TEXT NOT NULL,            -- spouse, parent, sibling, friend, care, family, knows, likes, takes, about
  provenance TEXT NOT NULL             -- why the link exists: relationship words, the patient file, a memory
);
CREATE INDEX IF NOT EXISTS kg_edges_patient_idx ON kg_edges (patient_id);
CREATE TABLE IF NOT EXISTS kg_state (
  patient_id  INT PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  built_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  nodes       INT NOT NULL DEFAULT 0,
  edges       INT NOT NULL DEFAULT 0,
  builds      INT NOT NULL DEFAULT 1
);
