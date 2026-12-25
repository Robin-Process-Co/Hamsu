-- Single use of an operator token by a publication (D-161); same shape as the other services.
CREATE TABLE operator_token_use (
  token_id TEXT PRIMARY KEY,
  used_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX operator_token_use_expiry_idx ON operator_token_use (expires_at);
