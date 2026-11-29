-- The patient's own section: a patient signs in with their patient code and a PIN the team sets.
-- A patient is a user with role 'patient', tied to exactly one patient record. They can read their own data and
-- review memories; they cannot change anything else (enforced in the API, not only the screens).

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','caregiver','patient'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS patient_id INT UNIQUE REFERENCES patients(id) ON DELETE CASCADE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_set_at TIMESTAMPTZ;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_patient_role_check;
ALTER TABLE users ADD CONSTRAINT users_patient_role_check CHECK (role <> 'patient' OR patient_id IS NOT NULL);
