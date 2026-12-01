-- A geofence is a named place already stored in the patient file. These tables only keep
-- a transition (entered/left), not another copy of the location trace.
CREATE TABLE IF NOT EXISTS geofence_states (
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  place_id INT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  device_id INT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  inside BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, place_id, device_id)
);

CREATE TABLE IF NOT EXISTS geofence_events (
  id SERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  place_id INT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  device_id INT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  transition TEXT NOT NULL CHECK (transition IN ('entered','left')),
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS geofence_events_patient_ts_idx ON geofence_events (patient_id, ts DESC);
