-- Decisions D-166 to D-170: settled-volume ledger for the Tiered tariff.
-- Every table here is append-only: a correction is a new row, never an edit.

-- When the competition reached `Closed, allocated`. Set once, by the transaction that decides it.
-- NULL for competitions closed before this migration: their time comes from the reviewed
-- historical import (D-169), not from a guess.
ALTER TABLE competition_opportunity ADD COLUMN closed_allocated_at TIMESTAMPTZ NULL;

-- Decision D-029 evidence: the determination a Tiered invoice was calculated from.
ALTER TABLE invoice ADD COLUMN tier_determination_id UUID NULL;

-- One authorized payment confirmation of one fee invoice, as stated by contract-service
-- (D-110). `confirmed_at` is the confirmation time of the owner of the fact, not the time
-- this service processed the event.
CREATE TABLE invoice_settlement (
  payment_confirmation_id TEXT PRIMARY KEY CHECK (length(payment_confirmation_id) BETWEEN 1 AND 200),
  invoice_id              UUID NOT NULL REFERENCES invoice (invoice_id),
  confirmed_at            TIMESTAMPTZ NOT NULL,
  -- When the money was paid, if the owner of the fact states it. Evidence only: it never
  -- decides a window. A payment cannot be later than its confirmation.
  paid_at                 TIMESTAMPTZ NULL CHECK (paid_at IS NULL OR paid_at <= confirmed_at),
  source_event_id         UUID NULL,
  source                  TEXT NOT NULL CHECK (source IN ('event', 'import')),
  recorded_at             TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX invoice_settlement_invoice_idx ON invoice_settlement (invoice_id);
CREATE TRIGGER invoice_settlement_append_only
  BEFORE UPDATE OR DELETE ON invoice_settlement
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- Withdrawal of a payment confirmation, as stated by contract-service in
-- `payment.confirmation_withdrawn` (D-168, D-175, D-177). The authoritative record, with its
-- reason and evidence reference, is in PG-contract; this row is what this service did with it.
-- `payment_confirmation_id` has no foreign key on purpose: a withdrawal may arrive before
-- its confirmation, and it must still stop that confirmation from ever counting.
CREATE TABLE volume_correction (
  correction_id           UUID PRIMARY KEY,
  withdrawal_id           TEXT NOT NULL UNIQUE CHECK (length(withdrawal_id) BETWEEN 1 AND 200),
  payment_confirmation_id TEXT NOT NULL UNIQUE CHECK (length(payment_confirmation_id) BETWEEN 1 AND 200),
  invoice_id              UUID NOT NULL REFERENCES invoice (invoice_id),
  -- The operator named by the envelope of the event. Verified by the producer, not here.
  actor_id                TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
  withdrawn_at            TIMESTAMPTZ NOT NULL,
  -- False when the withdrawal was recorded before its confirmation was known here.
  confirmation_known      BOOLEAN NOT NULL,
  before_state            JSONB NOT NULL,
  source_event_id         UUID NULL,
  correlation_id          TEXT NULL,
  causation_id            TEXT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER volume_correction_append_only
  BEFORE UPDATE OR DELETE ON volume_correction
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- Every change of an invoice's settlement status (D-177). `invoice.status` and
-- `invoice.settled_at` are a projection of the confirmations that still stand; this table is
-- its history and is never edited.
CREATE TABLE invoice_status_transition (
  transition_id            UUID PRIMARY KEY,
  transition_seq           BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  invoice_id               UUID NOT NULL REFERENCES invoice (invoice_id),
  previous_status          TEXT NOT NULL,
  resulting_status         TEXT NOT NULL,
  previous_settled_at      TIMESTAMPTZ NULL,
  resulting_settled_at     TIMESTAMPTZ NULL,
  cause                    TEXT NOT NULL CHECK (cause IN ('payment_confirmed', 'confirmation_withdrawn')),
  payment_confirmation_id  TEXT NOT NULL,
  correction_id            UUID NULL REFERENCES volume_correction (correction_id),
  -- The confirmations that stood when the status was computed.
  valid_confirmation_ids   JSONB NOT NULL,
  source_event_id          UUID NULL,
  recorded_at              TIMESTAMPTZ NOT NULL
);
CREATE INDEX invoice_status_transition_invoice_idx ON invoice_status_transition (invoice_id, transition_seq);
CREATE TRIGGER invoice_status_transition_append_only
  BEFORE UPDATE OR DELETE ON invoice_status_transition
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- The ledger. `trading_party_id` is the party identity of the identity service, the same
-- for every representative of the party and for both of its roles (D-167).
CREATE TABLE party_volume_entry (
  entry_id                UUID PRIMARY KEY,
  entry_seq               BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  trading_party_id        UUID NOT NULL,
  side                    TEXT NOT NULL CHECK (side IN ('organizer', 'winning_participant')),
  entry_type              TEXT NOT NULL CHECK (entry_type IN ('credit', 'import', 'reversal')),
  allocation_id           UUID NOT NULL REFERENCES allocation (allocation_id),
  invoice_id              UUID NOT NULL REFERENCES invoice (invoice_id),
  opportunity_id          UUID NOT NULL,
  payment_confirmation_id TEXT NOT NULL REFERENCES invoice_settlement (payment_confirmation_id),
  reverses_entry_id       UUID NULL REFERENCES party_volume_entry (entry_id),
  correction_id           UUID NULL REFERENCES volume_correction (correction_id),
  -- Allocation amount: accepted quantity x the winner's unit price (D-028). Negative for a reversal.
  amount_irr              NUMERIC NOT NULL,
  transaction_amount      NUMERIC NOT NULL,
  -- Non-IRR volume is disabled until the FX infrastructure is operational (D-167).
  transaction_currency    TEXT NOT NULL CHECK (transaction_currency = 'IRR'),
  closed_allocated_at     TIMESTAMPTZ NOT NULL,
  settled_at              TIMESTAMPTZ NOT NULL,
  qualified_at            TIMESTAMPTZ NOT NULL,
  -- Decides the first Tehran day on which the row counts (D-166).
  recorded_at             TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  source                  JSONB NOT NULL,
  CONSTRAINT party_volume_entry_qualified CHECK (qualified_at = GREATEST(closed_allocated_at, settled_at)),
  CONSTRAINT party_volume_entry_irr CHECK (amount_irr = transaction_amount),
  CONSTRAINT party_volume_entry_sign CHECK (
    (entry_type = 'reversal' AND amount_irr < 0 AND reverses_entry_id IS NOT NULL AND correction_id IS NOT NULL)
    OR (entry_type <> 'reversal' AND amount_irr > 0 AND reverses_entry_id IS NULL AND correction_id IS NULL)
  )
);
-- One credit per confirmation and party; a repeated or out-of-order event writes nothing.
CREATE UNIQUE INDEX party_volume_entry_credit_idx
  ON party_volume_entry (payment_confirmation_id) WHERE entry_type <> 'reversal';
-- A credit is reversed at most once.
CREATE UNIQUE INDEX party_volume_entry_reversal_idx
  ON party_volume_entry (reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
CREATE INDEX party_volume_entry_party_idx ON party_volume_entry (trading_party_id, qualified_at);
CREATE INDEX party_volume_entry_allocation_idx ON party_volume_entry (allocation_id, trading_party_id);
CREATE TRIGGER party_volume_entry_append_only
  BEFORE UPDATE OR DELETE ON party_volume_entry
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- The volume and tier of one trading party on one Tehran day under one bound configuration
-- version. Written once and reused by every allocation of that day, so the tier of a day
-- cannot move (D-166). It is the calculation evidence of the invoices that name it.
CREATE TABLE party_tier_determination (
  determination_id   UUID PRIMARY KEY,
  trading_party_id   UUID NOT NULL,
  tehran_date        DATE NOT NULL,
  config_version_id  UUID NOT NULL,
  window_days        INT NOT NULL CHECK (window_days >= 1),
  window_start       TIMESTAMPTZ NOT NULL,
  window_end         TIMESTAMPTZ NOT NULL,
  volume_irr         NUMERIC NOT NULL CHECK (volume_irr >= 0),
  tier_index         INT NOT NULL CHECK (tier_index >= 0),
  fee_rate_percent   NUMERIC NOT NULL CHECK (fee_rate_percent >= 0 AND fee_rate_percent <= 100),
  schedule           JSONB NOT NULL,
  counted_entry_ids  JSONB NOT NULL,
  counted_entries_sha256 TEXT NOT NULL,
  determined_at      TIMESTAMPTZ NOT NULL,
  UNIQUE (trading_party_id, tehran_date, config_version_id),
  CHECK (window_start < window_end)
);
CREATE TRIGGER party_tier_determination_append_only
  BEFORE UPDATE OR DELETE ON party_tier_determination
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
ALTER TABLE invoice
  ADD CONSTRAINT invoice_tier_determination_fk
  FOREIGN KEY (tier_determination_id) REFERENCES party_tier_determination (determination_id);
ALTER TABLE invoice
  ADD CONSTRAINT invoice_tiered_has_determination
  CHECK (tariff_model <> 'tiered' OR tier_determination_id IS NOT NULL);

-- Ledger prerequisites. Both must exist before any Tiered fee is calculated.
-- `history_complete` is written only by the approved historical import (D-169).
-- `trading_party_identity_confirmed` records that the identity owner's party id is confirmed
-- as the stable trading-party identity (D-167). Nothing in this service writes it: it is
-- recorded only under the approved identity contract. Until then volume could be split
-- between several ids of one company, so no tier is determined.
CREATE TABLE volume_ledger_milestone (
  milestone          TEXT PRIMARY KEY CHECK (milestone IN ('history_complete', 'trading_party_identity_confirmed')),
  report_sha256      TEXT NOT NULL,
  approval_reference TEXT NOT NULL CHECK (length(approval_reference) BETWEEN 3 AND 500),
  detail             JSONB NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER volume_ledger_milestone_append_only
  BEFORE UPDATE OR DELETE ON volume_ledger_milestone
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
