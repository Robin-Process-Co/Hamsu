-- D-136: server-side token ciphertext. Nullable so existing sessions remain valid.
-- Raw access and refresh tokens are never stored in these columns.

ALTER TABLE auth_session
  ADD COLUMN IF NOT EXISTS access_token_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS refresh_token_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS token_key_version TEXT,
  ADD COLUMN IF NOT EXISTS access_token_expires_at TIMESTAMPTZ;
