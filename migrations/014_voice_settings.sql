-- How the voice sounds, per patient. The team, a connected caregiver and the patient can each adjust it (the patient only the
-- voice and the pace). Anything left empty uses the server default.
CREATE TABLE IF NOT EXISTS voice_settings (
  patient_id  INT PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  voice_id    TEXT,
  voice_name  TEXT,
  speed       NUMERIC(3,2) CHECK (speed BETWEEN 0.7 AND 1.2),
  stability   NUMERIC(3,2) CHECK (stability BETWEEN 0 AND 1),
  similarity  NUMERIC(3,2) CHECK (similarity BETWEEN 0 AND 1),
  model_id    TEXT,
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
