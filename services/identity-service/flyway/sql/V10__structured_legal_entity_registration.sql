-- Structured legal-entity registration (D-123 amendment 2026-12-22, TASK 13C). Forward-only.
--
-- New registrations record structured fields; the legacy free-text columns stay as they are
-- for existing rows and become optional for new ones. Nothing here parses or rewrites legacy
-- text into structured values. Existing columns are reused: organization.registration_number
-- (V7) and organization.company_national_id / organization_operator.ceo_national_code (V9).
-- No column encodes a jurisdiction-specific mandatory rule; those stay OPEN.
-- The whole file runs as one implicit transaction, so a failure leaves nothing half-applied.

ALTER TABLE organization ALTER COLUMN company_registration_info DROP NOT NULL;
ALTER TABLE organization_operator ALTER COLUMN ceo_identity_info DROP NOT NULL;

-- 'legacy_text': recorded before V10 through the free-text fields.
-- 'structured': recorded through the structured fields below.
ALTER TABLE organization ADD COLUMN IF NOT EXISTS registration_data_format TEXT NOT NULL DEFAULT 'legacy_text';

-- Company information collected at registration.
ALTER TABLE organization ADD COLUMN IF NOT EXISTS company_type TEXT NULL;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS company_type_other TEXT NULL;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS registration_date DATE NULL;

-- Contact information: progressive profile, after registration. Nullable until collected.
ALTER TABLE organization ADD COLUMN IF NOT EXISTS official_phone TEXT NULL;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS postal_code TEXT NULL;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS province TEXT NULL;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS city TEXT NULL;
ALTER TABLE organization ADD COLUMN IF NOT EXISTS registered_address TEXT NULL;

-- CEO information. Name and nationality at registration; the rest progressive.
-- ceo_full_name (V1) stays the display composition of first and last name.
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_first_name TEXT NULL;
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_last_name TEXT NULL;
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_nationality_country_code TEXT NULL;
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_foreign_identifier TEXT NULL;
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_birth_date DATE NULL;
ALTER TABLE organization_operator ADD COLUMN IF NOT EXISTS ceo_mobile_e164 TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_registration_data_format_check') THEN
    ALTER TABLE organization ADD CONSTRAINT organization_registration_data_format_check
      CHECK (registration_data_format IN ('legacy_text', 'structured'));
  END IF;
  -- A legacy row keeps its free text; a structured row carries the structured minimum.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_registration_data_present_check') THEN
    ALTER TABLE organization ADD CONSTRAINT organization_registration_data_present_check
      CHECK (
        (registration_data_format = 'legacy_text' AND company_registration_info IS NOT NULL)
        OR (registration_data_format = 'structured' AND company_type IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organization_operator_ceo_data_present_check') THEN
    ALTER TABLE organization_operator ADD CONSTRAINT organization_operator_ceo_data_present_check
      CHECK (
        ceo_identity_info IS NOT NULL
        OR (ceo_first_name IS NOT NULL AND ceo_last_name IS NOT NULL AND ceo_nationality_country_code IS NOT NULL)
      );
  END IF;
END $$;
