-- Safe zones: a place the caregiver marks on a map as somewhere the patient should be (home, the park, the clinic). When the phone reports
-- that they have left it and they do not return within the grace period, the caregiver gets an alert. The location engine is unchanged:
-- a zone is still a named place with a circle; these columns only say whether leaving it matters and how long to wait.
ALTER TABLE places ADD COLUMN IF NOT EXISTS safe_zone BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE places ADD COLUMN IF NOT EXISTS grace_minutes INT NOT NULL DEFAULT 5 CHECK (grace_minutes BETWEEN 1 AND 120);

CREATE TABLE IF NOT EXISTS zone_alerts (
  id              BIGSERIAL PRIMARY KEY,
  patient_id      INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  place_id        INT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  left_at         TIMESTAMPTZ NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','raised','acknowledged','resolved')),  -- pending = inside the grace period
  raised_at       TIMESTAMPTZ,
  acknowledged_by TEXT,
  acknowledged_at TIMESTAMPTZ,
  resolved_at     TIMESTAMPTZ,
  resolved_by     TEXT                      -- "returned" when the phone is back inside, or the caregiver's name
);
CREATE INDEX IF NOT EXISTS zone_alerts_patient_idx ON zone_alerts (patient_id, status, left_at DESC);
