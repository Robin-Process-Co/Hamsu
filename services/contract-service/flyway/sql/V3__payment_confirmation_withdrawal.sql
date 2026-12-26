-- Correction of a payment confirmation (Decisions D-168, D-175).
--
-- A confirmation is never changed or deleted. Its withdrawal is a separate, append-only
-- record that names it. An administrative withdrawal is not a bank refund: it states that
-- the confirmation should not stand, nothing more.

CREATE TABLE payment_confirmation_withdrawal (
  withdrawal_id           UUID PRIMARY KEY,
  -- One withdrawal per confirmation.
  payment_confirmation_id UUID NOT NULL UNIQUE REFERENCES payment_confirmation (payment_confirmation_id),
  invoice_id              UUID NOT NULL,
  reason                  TEXT NOT NULL CHECK (btrim(reason) <> ''),
  evidence_reference      TEXT NULL,
  withdrawn_by_actor_id   TEXT NOT NULL CHECK (withdrawn_by_actor_id <> ''),
  -- The service clock at the withdrawal.
  withdrawn_at            TIMESTAMPTZ NOT NULL,
  request_id              UUID NOT NULL UNIQUE,
  correlation_id          TEXT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX payment_confirmation_withdrawal_invoice_idx ON payment_confirmation_withdrawal (invoice_id);

CREATE FUNCTION payment_confirmation_withdrawal_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payment_confirmation_withdrawal is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER payment_confirmation_withdrawal_no_change
  BEFORE UPDATE OR DELETE ON payment_confirmation_withdrawal
  FOR EACH ROW EXECUTE FUNCTION payment_confirmation_withdrawal_is_immutable();

-- "At most one successful confirmation per invoice" (D-110) now means one that is not
-- withdrawn. An index cannot see the withdrawal table, so the rule is enforced by a trigger
-- that serializes confirmations and withdrawals of one invoice.
DROP INDEX payment_confirmation_one_success_idx;

CREATE FUNCTION payment_confirmation_one_effective() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'succeeded' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('payment-confirmation:' || NEW.invoice_id::text, 0));
    IF EXISTS (
      SELECT 1 FROM payment_confirmation c
       WHERE c.invoice_id = NEW.invoice_id AND c.status = 'succeeded'
         AND NOT EXISTS (SELECT 1 FROM payment_confirmation_withdrawal w WHERE w.payment_confirmation_id = c.payment_confirmation_id)
    ) THEN
      RAISE EXCEPTION 'invoice % already has a confirmation in force', NEW.invoice_id
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'payment_confirmation_one_effective';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_confirmation_one_effective_check
  BEFORE INSERT ON payment_confirmation
  FOR EACH ROW EXECUTE FUNCTION payment_confirmation_one_effective();

CREATE FUNCTION payment_confirmation_withdrawal_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('payment-confirmation:' || NEW.invoice_id::text, 0));
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_confirmation_withdrawal_serialize
  BEFORE INSERT ON payment_confirmation_withdrawal
  FOR EACH ROW EXECUTE FUNCTION payment_confirmation_withdrawal_lock();
