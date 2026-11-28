CREATE TABLE IF NOT EXISTS onboarding_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_id TEXT NOT NULL UNIQUE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  clinic_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (
    status IN ('draft', 'submitted', 'under_review', 'in_progress', 'awaiting_information', 'ready_for_deployment', 'completed')
  ),
  website_launch JSONB NOT NULL DEFAULT '{}'::jsonb,
  clinic_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  doctors JSONB NOT NULL DEFAULT '[]'::jsonb,
  services JSONB NOT NULL DEFAULT '[]'::jsonb,
  timings JSONB NOT NULL DEFAULT '{}'::jsonb,
  appointment_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  payment_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  notifications JSONB NOT NULL DEFAULT '{}'::jsonb,
  knowledge_base JSONB NOT NULL DEFAULT '{}'::jsonb,
  booking_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  branding JSONB NOT NULL DEFAULT '{}'::jsonb,
  technical_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  billing JSONB NOT NULL DEFAULT '{}'::jsonb,
  additional_reqs JSONB NOT NULL DEFAULT '{}'::jsonb,
  files JSONB NOT NULL DEFAULT '[]'::jsonb,
  admin_notes TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS onboarding_reference_idx ON onboarding_submissions (reference_id);
CREATE INDEX IF NOT EXISTS onboarding_status_idx ON onboarding_submissions (status);
CREATE INDEX IF NOT EXISTS onboarding_clinic_name_idx ON onboarding_submissions (LOWER(clinic_name));
CREATE INDEX IF NOT EXISTS onboarding_email_idx ON onboarding_submissions (LOWER(email));
CREATE INDEX IF NOT EXISTS onboarding_created_idx ON onboarding_submissions (created_at DESC);

DROP TRIGGER IF EXISTS onboarding_set_updated_at ON onboarding_submissions;
CREATE TRIGGER onboarding_set_updated_at BEFORE UPDATE ON onboarding_submissions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
