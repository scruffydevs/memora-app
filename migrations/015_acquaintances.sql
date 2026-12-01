-- The people web: everyone the patient meets or talks about day to day, apart from the family and care circle (contacts).
-- A name noticed in the diary, a spoken note or a memory becomes one individual here, and everything later said or captured about
-- them builds under that same person. It is derived from what was written, so it keeps itself current; a person decides what stays.
CREATE TABLE IF NOT EXISTS acquaintances (
  id            BIGSERIAL PRIMARY KEY,
  patient_id    INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  name_key      TEXT NOT NULL,
  relation_hint TEXT,                         -- "friend", "girlfriend of Shakti": as written, never guessed beyond the words
  first_seen    TIMESTAMPTZ,
  last_seen     TIMESTAMPTZ,
  mentions      INT NOT NULL DEFAULT 0,       -- how many diary lines and memories name them
  days          INT NOT NULL DEFAULT 0,       -- on how many different days
  status        TEXT NOT NULL DEFAULT 'noticed' CHECK (status IN ('noticed','confirmed','dismissed')),
  contact_id    INT REFERENCES contacts(id) ON DELETE SET NULL,  -- set when the team adds them to People (the family web)
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  UNIQUE (patient_id, name_key)
);
CREATE TABLE IF NOT EXISTS acquaintance_mentions (
  acquaintance_id BIGINT NOT NULL REFERENCES acquaintances(id) ON DELETE CASCADE,
  source_table    TEXT NOT NULL,              -- entries or memories
  source_id       BIGINT NOT NULL,
  ts              TIMESTAMPTZ,
  PRIMARY KEY (acquaintance_id, source_table, source_id)
);
CREATE TABLE IF NOT EXISTS acquaintance_links (
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  a_id       BIGINT NOT NULL REFERENCES acquaintances(id) ON DELETE CASCADE,
  b_id       BIGINT NOT NULL REFERENCES acquaintances(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,                   -- friend, girlfriend, brother... or "mentioned together"
  PRIMARY KEY (a_id, b_id, type)
);
CREATE INDEX IF NOT EXISTS acquaintances_patient_idx ON acquaintances (patient_id);
ALTER TABLE kg_nodes DROP CONSTRAINT IF EXISTS kg_nodes_kind_check;
ALTER TABLE kg_nodes ADD CONSTRAINT kg_nodes_kind_check CHECK (kind IN ('patient','person','place','theme','medicine','memory','acquaintance'));
