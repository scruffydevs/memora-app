-- Close family and assigned carers: who is in the close circle, what each carer is there to do, and where a person came from.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS designation TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS circle TEXT NOT NULL DEFAULT 'other';
ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_circle_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_circle_check CHECK (circle IN ('close','carer','other'));
-- 'onboarding' people follow the onboarding answers (removed there, removed here); 'manual' people are only changed by hand.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
