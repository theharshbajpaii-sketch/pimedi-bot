ALTER TABLE clinic_settings
  ADD COLUMN IF NOT EXISTS images JSONB NOT NULL
  DEFAULT '{"doctorPhoto":null,"heroPhoto":null,"gallery":[]}'::jsonb;
