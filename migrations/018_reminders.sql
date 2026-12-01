-- The Remind tab: things the patient said (or the glasses saw) that are worth finding again, sorted into kinds:
--   belonging    where something was left ("keys: on the kitchen table")
--   remember     something to keep in mind ("read up to page 64")
--   todo         something they meant to do
--   appointment  something at a time
-- They are read from the diary and spoken notes (by an AI model when it is set up, plain wording rules otherwise), or sent in by the glasses.
-- The newest place for each belonging is the answer; older places are kept as history.
CREATE TABLE IF NOT EXISTS reminders (
  id           BIGSERIAL PRIMARY KEY,
  patient_id   INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('belonging','remember','todo','appointment')),
  item         TEXT NOT NULL,              -- keys, glasses, the book
  place        TEXT,                       -- "on the kitchen table" (belongings)
  detail       TEXT,                       -- the rest, as said
  when_text    TEXT,                       -- "on Friday at 4" (appointments), as said
  source_table TEXT NOT NULL,              -- entries, glasses, team
  source_id    BIGINT,
  source_kind  TEXT NOT NULL,              -- voice, typed, glasses, team
  noted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','dismissed')),
  decided_by   TEXT,
  by_ai        BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS reminders_patient_idx ON reminders (patient_id, kind, noted_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS reminders_source_uniq ON reminders (patient_id, source_table, source_id, kind, item) WHERE source_id IS NOT NULL;
-- which diary entries have already been read for reminders, so an AI model is asked once per entry
CREATE TABLE IF NOT EXISTS reminder_scans (
  entry_id BIGINT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE
);
