-- Ownership and scan state of support attachments. Bytes live in the shared private storage.
CREATE TABLE support_attachment (
  attachment_id UUID PRIMARY KEY,
  ticket_id UUID NOT NULL REFERENCES customer_ticket (ticket_id),
  uploader_account_id UUID NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  content_sha256 CHAR(64) NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  status TEXT NOT NULL CHECK (status IN ('quarantined', 'clean', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  scanned_at TIMESTAMPTZ
);
CREATE INDEX support_attachment_ticket_idx ON support_attachment (ticket_id);
