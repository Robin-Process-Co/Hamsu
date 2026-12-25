-- Decision D-161: a sensitive Admin command accepts an operator token once. The token id is
-- recorded before the command runs; a second use finds the row. Rows are pruned after expiry.
CREATE TABLE operator_token_use (
  token_id    TEXT PRIMARY KEY CHECK (length(token_id) BETWEEN 1 AND 200),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operator_token_use_expiry_idx ON operator_token_use (expires_at);
