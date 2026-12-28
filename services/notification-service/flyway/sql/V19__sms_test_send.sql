-- Controlled test sends of an SMS provider (one fixed text, a number typed by the operator).
-- The number is kept masked only and the text is not kept. Nothing is enabled by this migration.
CREATE TABLE sms_test_send (
  test_id UUID PRIMARY KEY,
  provider_key TEXT NOT NULL REFERENCES sms_provider (provider_key),
  requested_by UUID NOT NULL,
  recipient_masked TEXT NOT NULL,
  -- 'sending' stays if the service stops mid-call: it is never sent again.
  outcome TEXT NOT NULL DEFAULT 'sending' CHECK (outcome IN ('sending', 'accepted', 'refused', 'unknown', 'unavailable')),
  error_code TEXT NULL,
  provider_message_id TEXT NULL,
  delivery_state TEXT NULL CHECK (delivery_state IN ('submitted', 'delivered', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX sms_test_send_recent_idx ON sms_test_send (created_at DESC);
