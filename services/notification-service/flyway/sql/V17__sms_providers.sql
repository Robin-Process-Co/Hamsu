-- SMS providers as the Admin Panel configures them, and delivery tracking of SMS records.
-- Credentials are not here: they are delivered from Vault. Nothing is enabled by this migration.
CREATE TABLE sms_provider (
  provider_key TEXT PRIMARY KEY CHECK (provider_key IN ('magfa', 'finnotech')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  sender TEXT NULL,
  row_version INT NOT NULL DEFAULT 1,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX sms_provider_one_default ON sms_provider (is_default) WHERE is_default;
-- Magfa is the default (owner decision, 2026-12-25). Finnotech has no operational SMS operation
-- within the contracted scopes, so no adapter exists for it.
INSERT INTO sms_provider (provider_key, is_default) VALUES ('magfa', TRUE), ('finnotech', FALSE);

-- What the provider reports after acceptance. Acceptance alone is not delivery.
ALTER TABLE notification_record
  ADD COLUMN delivery_state TEXT NULL CHECK (delivery_state IN ('submitted', 'delivered', 'failed', 'unreported')),
  ADD COLUMN delivery_checked_at TIMESTAMPTZ NULL;
