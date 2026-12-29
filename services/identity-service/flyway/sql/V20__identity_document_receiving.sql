-- A file is on record before it goes to the store (Decision D-209 item 3). Forward-only.
-- 'receiving': the store has not confirmed the file yet. 'lost': it never did in time, or the file is no longer
-- wanted; the store may hold something under object_key. Neither is scanned, and neither becomes evidence.
ALTER TABLE verification_document
  DROP CONSTRAINT verification_document_scan_check,
  ADD CONSTRAINT verification_document_scan_check CHECK (
    scan_status IN ('receiving', 'lost', 'pending', 'failed', 'clean', 'infected')
    AND (scan_status IN ('clean', 'infected')) = (scanned_at IS NOT NULL));
