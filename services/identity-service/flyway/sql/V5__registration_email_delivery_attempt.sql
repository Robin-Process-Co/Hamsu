-- D-133: registration verification-email delivery attempts (Admin report source).
-- Never store OTP, tokens, message bodies, or SMTP credentials in this table.

CREATE TABLE IF NOT EXISTS registration_email_delivery_attempt (
  attempt_id UUID PRIMARY KEY,
  challenge_id UUID NULL,
  registration_request_id UUID NULL,
  recipient_email TEXT NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT NULL,
  error_detail TEXT NULL,
  attempted_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS registration_email_delivery_attempt_attempted_at_desc_idx
  ON registration_email_delivery_attempt (attempted_at DESC);

CREATE INDEX IF NOT EXISTS registration_email_delivery_attempt_attempted_at_idx
  ON registration_email_delivery_attempt (attempted_at);

CREATE INDEX IF NOT EXISTS registration_email_delivery_attempt_challenge_idx
  ON registration_email_delivery_attempt (challenge_id);
