-- A face the camera saw several times that matches no one in People. One small snapshot is kept, encrypted like every photo, and waits as a
-- blank "New person" card for a caregiver. A person decides: give them a name and note their agreement, or reject it and the snapshot is deleted.
CREATE TABLE IF NOT EXISTS face_snapshots (
  id         BIGSERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL,
  iv         BYTEA NOT NULL,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE acquaintances ADD COLUMN IF NOT EXISTS snapshot_id BIGINT REFERENCES face_snapshots(id) ON DELETE SET NULL;
