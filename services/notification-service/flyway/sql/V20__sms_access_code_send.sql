-- One row per access code handed to the SMS provider for identity-service. The code and the message
-- text are never stored. message_key makes a repeated request answer without sending again.
CREATE TABLE sms_access_code_send (
  message_key UUID PRIMARY KEY,
  recipient_masked TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'sending'
    CHECK (outcome IN ('sending', 'accepted', 'refused', 'unavailable', 'unknown')),
  error_code TEXT NULL,
  provider_message_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
