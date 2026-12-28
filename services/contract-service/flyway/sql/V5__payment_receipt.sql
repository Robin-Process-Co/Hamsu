-- Payment receipt: the evidence a payer submits for a bank transfer (data-models.md §5.5,
-- fees-invoices-payment.md §6, Decision D-005).
--
-- A receipt is evidence only. It confirms nothing: confirmation stays the separate, authorized
-- record of payment_confirmation. Several receipts may exist for one invoice, and the same
-- transaction reference may appear more than once; the documents define no rule for those
-- cases, so none is enforced here and nothing is accepted automatically.

CREATE TABLE payment_receipt (
  receipt_id            UUID PRIMARY KEY,
  invoice_id            UUID NOT NULL,
  uploader_party_id     UUID NULL,
  -- The key of the stored file; the file itself never enters this database (D-086).
  object_key            TEXT NOT NULL CHECK (btrim(object_key) <> ''),
  transaction_reference TEXT NULL CHECK (transaction_reference IS NULL OR btrim(transaction_reference) <> ''),
  review_status         TEXT NOT NULL DEFAULT 'uploaded'
                        CHECK (review_status IN ('uploaded', 'under_review', 'accepted_for_confirmation', 'rejected')),
  uploaded_at           TIMESTAMPTZ NOT NULL,
  -- Idempotency of the submitting command.
  request_id            UUID NOT NULL UNIQUE,
  -- Who moved the review last, when, and why. Internal: never shown to the payer.
  reviewed_by_actor_id  TEXT NULL,
  reviewed_at           TIMESTAMPTZ NULL,
  review_note           TEXT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payment_receipt_review_actor_chk CHECK (
    (review_status = 'uploaded' AND reviewed_by_actor_id IS NULL AND reviewed_at IS NULL)
    OR (review_status <> 'uploaded' AND reviewed_by_actor_id IS NOT NULL AND btrim(reviewed_by_actor_id) <> '' AND reviewed_at IS NOT NULL)
  ),
  -- A rejection states its reason.
  CONSTRAINT payment_receipt_rejection_note_chk CHECK (review_status <> 'rejected' OR (review_note IS NOT NULL AND btrim(review_note) <> ''))
);
CREATE INDEX payment_receipt_invoice_idx ON payment_receipt (invoice_id, uploaded_at);
CREATE INDEX payment_receipt_reference_idx ON payment_receipt (transaction_reference) WHERE transaction_reference IS NOT NULL;

-- A receipt is submitted as 'uploaded' and its evidence never changes. Only the review moves,
-- and only forward: uploaded -> under_review -> accepted_for_confirmation | rejected, or from
-- uploaded straight to an outcome. An outcome is final; a new receipt is a new row.
CREATE FUNCTION payment_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
     OR NEW.transaction_reference IS DISTINCT FROM OLD.transaction_reference THEN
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
CREATE TRIGGER payment_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_receipt
  FOR EACH ROW EXECUTE FUNCTION payment_receipt_guard();
CREATE TRIGGER payment_receipt_no_truncate BEFORE TRUNCATE ON payment_receipt
  FOR EACH STATEMENT EXECUTE FUNCTION payment_record_no_truncate();
