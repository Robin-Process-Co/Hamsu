-- Authoritative payment confirmation (Decisions D-063, D-110; data-models.md §5.4) and the
-- transactional outbox (data-models.md §0, Decision D-065).
--
-- A row is the persisted financial fact. The event `payment.confirmed` is written in the same
-- transaction and only repeats what the row holds. Rows are never changed or deleted: a
-- correction is a separate operation that is not part of this migration.

CREATE TABLE payment_confirmation (
  payment_confirmation_id UUID PRIMARY KEY,
  invoice_id              UUID NOT NULL,
  allocation_id           UUID NULL,
  liable_party_id         UUID NULL,
  status                  TEXT NOT NULL CHECK (status IN ('succeeded', 'rejected')),
  confirmed_by_actor_id   TEXT NOT NULL CHECK (confirmed_by_actor_id <> ''),
  justification           TEXT NULL,
  -- When the authorized confirmation was made: the service clock, never a caller's statement.
  confirmed_at            TIMESTAMPTZ NOT NULL,
  -- When the funds were actually received, as established from the bank evidence.
  paid_at                 TIMESTAMPTZ NULL,
  -- The fee invoice amount that was confirmed as fully settled, and its currency.
  amount                  NUMERIC NULL CHECK (amount IS NULL OR amount > 0),
  currency                TEXT NULL,
  -- Identifier of the confirming command: a repeated command returns the first result.
  request_id              UUID NOT NULL UNIQUE,
  correlation_id          TEXT NULL,
  -- When this row was written.
  created_at              TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payment_confirmation_paid_before_confirmed CHECK (paid_at IS NULL OR paid_at <= confirmed_at),
  CONSTRAINT payment_confirmation_irr_only CHECK (currency IS NULL OR currency = 'IRR'),
  CONSTRAINT payment_confirmation_succeeded_complete CHECK (
    status <> 'succeeded'
    OR (allocation_id IS NOT NULL AND liable_party_id IS NOT NULL AND paid_at IS NOT NULL
        AND amount IS NOT NULL AND currency IS NOT NULL)
  )
);
-- At most one successful confirmation per invoice (Decision D-110).
CREATE UNIQUE INDEX payment_confirmation_one_success_idx ON payment_confirmation (invoice_id) WHERE status = 'succeeded';
CREATE INDEX payment_confirmation_invoice_idx ON payment_confirmation (invoice_id);

CREATE FUNCTION payment_confirmation_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payment_confirmation is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER payment_confirmation_no_change
  BEFORE UPDATE OR DELETE ON payment_confirmation
  FOR EACH ROW EXECUTE FUNCTION payment_confirmation_is_immutable();

CREATE TABLE outbox_message (
  outbox_id      UUID PRIMARY KEY,
  event_id       UUID NOT NULL UNIQUE,
  aggregate_id   UUID NOT NULL,
  event_type     TEXT NOT NULL,
  schema_version INT NOT NULL,
  payload        JSONB NOT NULL,
  headers        JSONB NULL,
  status         TEXT NOT NULL CHECK (status IN ('pending', 'published', 'failed')),
  created_at     TIMESTAMPTZ NOT NULL,
  published_at   TIMESTAMPTZ NULL,
  attempt_count  INT NOT NULL DEFAULT 0,
  last_error     TEXT NULL
);
CREATE INDEX outbox_message_poll_idx ON outbox_message (status, created_at);
CREATE INDEX outbox_message_aggregate_idx ON outbox_message (aggregate_id);
