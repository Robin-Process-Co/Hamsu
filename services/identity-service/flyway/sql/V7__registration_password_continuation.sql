-- Password-step continuation for a verified registration.
-- Stores only a hash. The raw token is an HttpOnly cookie, never a URL parameter.
-- The registration request id alone does not authorize password creation.

CREATE TABLE IF NOT EXISTS registration_password_continuation (
  continuation_id UUID PRIMARY KEY,
  registration_request_id UUID NOT NULL UNIQUE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL
);
