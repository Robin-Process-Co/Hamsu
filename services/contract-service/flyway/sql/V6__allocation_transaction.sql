-- The record of an established transaction (Decisions D-288, D-291; data-models.md §5.3A).
-- One row per allocation, written once from `allocation.established` of competition-service, which
-- stays the authority for the establishment and for the fee debts. The row names the allocation, its
-- two parties and the moment of mutual disclosure. It carries no name, no amount and no confirmation
-- detail. Append-only: the migration itself refuses UPDATE, DELETE and TRUNCATE.

CREATE TABLE allocation_transaction (
  allocation_id        UUID PRIMARY KEY,
  opportunity_id       UUID NOT NULL,
  organizer_party_id   UUID NOT NULL,
  participant_party_id UUID NOT NULL,
  established_at       TIMESTAMPTZ NOT NULL,
  -- The event that stated the fact: the idempotency key and the audit reference of the record.
  source_event_id      UUID NOT NULL UNIQUE,
  recorded_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT allocation_transaction_two_parties CHECK (organizer_party_id <> participant_party_id)
);

CREATE INDEX allocation_transaction_opportunity_idx ON allocation_transaction (opportunity_id);

CREATE FUNCTION allocation_transaction_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'allocation_transaction is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER allocation_transaction_no_change
  BEFORE UPDATE OR DELETE ON allocation_transaction
  FOR EACH ROW EXECUTE FUNCTION allocation_transaction_is_immutable();

CREATE TRIGGER allocation_transaction_no_truncate
  BEFORE TRUNCATE ON allocation_transaction
  FOR EACH STATEMENT EXECUTE FUNCTION allocation_transaction_is_immutable();
