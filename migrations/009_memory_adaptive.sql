-- Memora Core, milestone 2: the adaptive layer.
-- Memories can now be proposed from what people say or write (candidates), reviewed, reinforced by use and feedback,
-- and ranked by how recent, trusted and useful they have proved. Nothing here changes an existing memory's words.

ALTER TABLE memories DROP CONSTRAINT IF EXISTS memories_status_check;
ALTER TABLE memories ADD CONSTRAINT memories_status_check CHECK (status IN ('active','superseded','retracted','candidate','rejected'));

-- candidate: proposed, waiting for a person (never used in answers). rejected: a person said no (kept so it is not proposed again).
ALTER TABLE memories ADD COLUMN IF NOT EXISTS proposed_supersedes_id BIGINT REFERENCES memories(id);
ALTER TABLE memories ADD COLUMN IF NOT EXISTS review_note TEXT;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS speaker TEXT CHECK (speaker IN ('patient','caregiver','team','system'));
ALTER TABLE memories ADD COLUMN IF NOT EXISTS use_count INT NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS memories_candidates_idx ON memories (patient_id) WHERE status = 'candidate';

-- What people say about a memory when it is used. Counts feed the ranking; the words of a note stay with the memory.
CREATE TABLE IF NOT EXISTS memory_feedback (
  id        BIGSERIAL PRIMARY KEY,
  memory_id BIGINT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  ts        TIMESTAMPTZ NOT NULL DEFAULT now(),
  signal    TEXT NOT NULL CHECK (signal IN ('helpful','unhelpful','wrong','confirmed')),
  actor     TEXT NOT NULL,
  note      TEXT
);
CREATE INDEX IF NOT EXISTS memory_feedback_memory_idx ON memory_feedback (memory_id);
