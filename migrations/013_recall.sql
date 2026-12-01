-- Recall practice. When the patient is trying to remember someone, Memora waits and encourages first. The team sets how long
-- it waits and how many nudges it may give, so the application never decides this alone. Trying to recall is good for them;
-- a nudge only follows after the waiting time the team chose, or when the patient asks for help.
CREATE TABLE IF NOT EXISTS recall_settings (
  patient_id    INT PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  enabled       BOOLEAN NOT NULL DEFAULT TRUE,   -- off: Memora never gives recall nudges
  wait_seconds  INT NOT NULL DEFAULT 12 CHECK (wait_seconds BETWEEN 3 AND 120),  -- how long to let them try before a nudge
  max_levels    INT NOT NULL DEFAULT 3 CHECK (max_levels BETWEEN 1 AND 4),       -- 1 kind of person, 2 a detail, 3 first letter, 4 the name
  daily_limit   INT NOT NULL DEFAULT 6 CHECK (daily_limit BETWEEN 1 AND 30),     -- recall sessions a day that may reach a nudge
  updated_by    TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS recall_sessions (
  id              BIGSERIAL PRIMARY KEY,
  patient_id      INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  target_contact_id INT REFERENCES contacts(id) ON DELETE SET NULL,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  level           INT NOT NULL DEFAULT 0,        -- nudges given so far
  last_nudge_at   TIMESTAMPTZ,
  recalled        BOOLEAN NOT NULL DEFAULT FALSE,
  touched_at      TIMESTAMPTZ NOT NULL DEFAULT now(),  -- the last time they spoke in this attempt
  ended_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS recall_sessions_patient_idx ON recall_sessions (patient_id, started_at DESC);
