-- Payment receipt routes (Decisions D-005, D-300).
--
-- 1. What was stored for a receipt: the type the shared file check established and the size in
--    bytes. Both are evidence and never change. Receipts recorded before this migration have none.
-- 2. The standard reason shown to the payer when a receipt is rejected (D-300 item 4). The list
--    is a proposal until it is confirmed; the internal note stays in review_note and is never shown.
-- 3. Single use of an operator token by the sensitive Admin commands of this service (D-161),
--    the same record as in competition-service.

ALTER TABLE payment_receipt
  ADD COLUMN content_type TEXT NULL CHECK (content_type IS NULL OR content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  ADD COLUMN size_bytes BIGINT NULL CHECK (size_bytes IS NULL OR size_bytes > 0),
  ADD COLUMN rejection_reason_code TEXT NULL
    CHECK (rejection_reason_code IS NULL OR rejection_reason_code IN ('unreadable', 'wrong_invoice', 'amount_mismatch', 'payment_not_found', 'duplicate', 'other')),
  ADD CONSTRAINT payment_receipt_rejection_code_chk CHECK (rejection_reason_code IS NULL OR review_status = 'rejected');

ALTER TABLE payment_receipt_review
  ADD COLUMN rejection_reason_code TEXT NULL
    CHECK (rejection_reason_code IS NULL OR rejection_reason_code IN ('unreadable', 'wrong_invoice', 'amount_mismatch', 'payment_not_found', 'duplicate', 'other')),
  ADD CONSTRAINT payment_receipt_review_rejection_code_chk CHECK (rejection_reason_code IS NULL OR to_status = 'rejected');

-- Who called: the Admin client of each review step and of each confirmation (D-161 item 6), and
-- where the bank evidence of a confirmation is kept (D-005: reconciliation before confirmation).
ALTER TABLE payment_receipt_review ADD COLUMN client_id TEXT NULL;
ALTER TABLE payment_confirmation
  ADD COLUMN confirmed_by_client_id TEXT NULL,
  ADD COLUMN evidence_reference TEXT NULL CHECK (evidence_reference IS NULL OR (btrim(evidence_reference) <> '' AND length(evidence_reference) <= 500));

-- The reviewer's work list reads one status, oldest first.
CREATE INDEX payment_receipt_status_idx ON payment_receipt (review_status, uploaded_at, receipt_id);

-- The same guard as in V5, with the two new evidence columns.
CREATE OR REPLACE FUNCTION payment_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.review_status <> 'uploaded' THEN
      RAISE EXCEPTION 'a payment receipt is submitted as uploaded' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_receipt rows are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.receipt_id, NEW.invoice_id, NEW.object_key, NEW.uploaded_at, NEW.request_id, NEW.created_at)
       IS DISTINCT FROM (OLD.receipt_id, OLD.invoice_id, OLD.object_key, OLD.uploaded_at, OLD.request_id, OLD.created_at)
     OR NEW.uploader_party_id IS DISTINCT FROM OLD.uploader_party_id
     OR NEW.transaction_reference IS DISTINCT FROM OLD.transaction_reference
     OR NEW.content_type IS DISTINCT FROM OLD.content_type
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes THEN
    RAISE EXCEPTION 'the evidence of a payment receipt cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT (
    (OLD.review_status = 'uploaded' AND NEW.review_status IN ('under_review', 'accepted_for_confirmation', 'rejected'))
    OR (OLD.review_status = 'under_review' AND NEW.review_status IN ('accepted_for_confirmation', 'rejected'))
  ) THEN
    RAISE EXCEPTION 'payment receipt review cannot move from % to %', OLD.review_status, NEW.review_status USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE operator_token_use (
  token_id    TEXT PRIMARY KEY CHECK (length(token_id) BETWEEN 1 AND 200),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operator_token_use_expiry_idx ON operator_token_use (expires_at);
