-- Recall practice adapts to each person, inside the limits the team set. When the patient places someone quickly, they are given a little longer
-- to do it themselves next time; when they struggle, a little less. The team's own waiting time stays the base and the floor is always 3 seconds.
CREATE TABLE IF NOT EXISTS recall_person_wait (
  patient_id    INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  contact_id    INT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  extra_seconds INT NOT NULL DEFAULT 0 CHECK (extra_seconds BETWEEN -6 AND 12),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, contact_id)
);

-- A face the phone could not match with anyone, seen more than once. Only a count per day is kept (never a picture), so a caregiver can be
-- asked "someone not in People was seen three times today: do you know who it is?"
CREATE TABLE IF NOT EXISTS unknown_faces (
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  seen       INT NOT NULL DEFAULT 0,
  PRIMARY KEY (patient_id, day)
);
