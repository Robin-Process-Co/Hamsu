-- Private files of a verification case (Decisions D-209 item 3, D-221 item 5, D-086). Forward-only and additive.
-- The row is the record of one stored file; the file itself is in the private store under object_key.
-- Nothing is released from quarantine but by a clean scan: 'pending' and 'failed' are quarantine, the other two are final.
ALTER TABLE verification_document
  -- The passport this file is an image of; NULL for a file of another kind.
  ADD COLUMN passport_document_id UUID NULL REFERENCES passport_document(passport_document_id),
  ADD COLUMN size_bytes BIGINT NULL,
  ADD COLUMN sha256 TEXT NULL,
  ADD COLUMN scan_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN scan_attempts INT NOT NULL DEFAULT 0,
  -- Not scanned (again) before this moment.
  ADD COLUMN scan_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN scanned_at TIMESTAMPTZ NULL,
  ADD CONSTRAINT verification_document_scan_check CHECK (
    scan_status IN ('pending', 'failed', 'clean', 'infected')
    AND (scan_status IN ('clean', 'infected')) = (scanned_at IS NOT NULL)),
  ADD CONSTRAINT verification_document_file_check CHECK (
    num_nulls(size_bytes, sha256) = 2 OR (num_nulls(size_bytes, sha256) = 0 AND size_bytes > 0 AND sha256 ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT verification_document_object_key_uq UNIQUE (object_key);

CREATE INDEX verification_document_scan_idx ON verification_document (scan_after) WHERE scan_status IN ('pending', 'failed');
CREATE INDEX verification_document_passport_idx ON verification_document (passport_document_id);
