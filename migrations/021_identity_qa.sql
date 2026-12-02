-- Linking a camera-spotted "New person" to someone already known (they were greeted by name), and keeping the patient's questions and
-- Memora's answers apart from the notes they ask Memora to remember.
ALTER TABLE acquaintances ADD COLUMN IF NOT EXISTS merged_into BIGINT REFERENCES acquaintances(id) ON DELETE SET NULL;
ALTER TABLE face_snapshots ADD COLUMN IF NOT EXISTS acquaintance_id BIGINT REFERENCES acquaintances(id) ON DELETE CASCADE;
UPDATE face_snapshots f SET acquaintance_id = a.id FROM acquaintances a WHERE a.snapshot_id = f.id AND f.acquaintance_id IS NULL;
CREATE TABLE IF NOT EXISTS person_merges (
  id          BIGSERIAL PRIMARY KEY,
  patient_id  INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  from_id     BIGINT NOT NULL REFERENCES acquaintances(id) ON DELETE CASCADE,  -- the "New person" card
  to_id       BIGINT NOT NULL REFERENCES acquaintances(id) ON DELETE CASCADE,  -- who they turned out to be
  from_name   TEXT NOT NULL,
  to_name     TEXT NOT NULL,
  evidence    TEXT NOT NULL,                  -- the greeting that said so
  snapshot_id BIGINT,
  entry_ids   BIGINT[] NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','undone')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS voice_turns (
  id         BIGSERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  ts         TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind       TEXT NOT NULL,                   -- question or where
  heard      TEXT NOT NULL,
  reply      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_turns_patient_idx ON voice_turns (patient_id, ts DESC);
