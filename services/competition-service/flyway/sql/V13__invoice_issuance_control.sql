-- Decision D-205, determination TD-015: independent invoice issuance control.
--
-- The state has one row. It is created disabled, the default of the decision: after this
-- migration no invoice is issued until the Super Admin enables issuance. A missing row
-- counts as disabled too. Nothing here changes an existing invoice.
CREATE TABLE invoice_issuance_control (
  singleton  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  enabled    BOOLEAN NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL,
  changed_by TEXT NOT NULL CHECK (length(changed_by) BETWEEN 1 AND 200)
);
INSERT INTO invoice_issuance_control (singleton, enabled, changed_at, changed_by)
VALUES (TRUE, FALSE, clock_timestamp(), 'migration:V13');

-- Every change of the state, in order. Rows are only added.
CREATE TABLE invoice_issuance_change (
  change_id        UUID PRIMARY KEY,
  enabled          BOOLEAN NOT NULL,
  previous_enabled BOOLEAN NOT NULL,
  actor_id         TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 200),
  changed_at       TIMESTAMPTZ NOT NULL
);
CREATE INDEX invoice_issuance_change_time_idx ON invoice_issuance_change (changed_at);

-- What an allocation owes an invoice for while issuance is disabled: one row per allocation
-- and liable side, written in the allocation transaction in place of the invoice, with the
-- terms the invoice would have carried. It has no invoice number: a number is taken only
-- when an invoice is issued.
CREATE TABLE invoice_obligation (
  obligation_id            UUID PRIMARY KEY,
  allocation_id            UUID NOT NULL REFERENCES allocation (allocation_id),
  liable_party_id          UUID NOT NULL,
  liable_side              TEXT NOT NULL CHECK (liable_side IN ('organizer', 'winning_participant')),
  opportunity_id           UUID NOT NULL,
  currency                 TEXT NOT NULL DEFAULT 'IRR' CHECK (currency = 'IRR'),
  fee_basis_amount         NUMERIC NOT NULL CHECK (fee_basis_amount >= 0),
  fee_amount_irr           NUMERIC NOT NULL CHECK (fee_amount_irr >= 0),
  fee_rate_percent         NUMERIC NOT NULL CHECK (fee_rate_percent >= 0),
  tariff_model             TEXT NOT NULL CHECK (tariff_model IN ('fixed', 'tiered')),
  tariff_config_version_id UUID NOT NULL,
  tier_determination_id    UUID NULL REFERENCES party_tier_determination (determination_id),
  recorded_at              TIMESTAMPTZ NOT NULL,
  -- Set once, by the reconciliation that issues the invoice of this obligation.
  invoice_id               UUID NULL REFERENCES invoice (invoice_id),
  reconciled_at            TIMESTAMPTZ NULL,
  UNIQUE (allocation_id, liable_side),
  UNIQUE (allocation_id, liable_party_id),
  UNIQUE (invoice_id),
  CHECK ((invoice_id IS NULL) = (reconciled_at IS NULL)),
  CHECK (tariff_model <> 'tiered' OR tier_determination_id IS NOT NULL)
);
CREATE INDEX invoice_obligation_pending_idx ON invoice_obligation (recorded_at) WHERE invoice_id IS NULL;

-- Guards, in the manner of V11: they run with the caller's own rights.
CREATE FUNCTION invoice_issuance_change_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the history of invoice issuance cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER invoice_issuance_change_guard_trg BEFORE UPDATE OR DELETE ON invoice_issuance_change
  FOR EACH ROW EXECUTE FUNCTION invoice_issuance_change_guard();
CREATE TRIGGER invoice_issuance_change_no_truncate BEFORE TRUNCATE ON invoice_issuance_change
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();

-- An obligation is never removed, and its terms never change. It is recorded without an invoice;
-- only its invoice is set, once, and only to the invoice of the same allocation, side and party.
CREATE FUNCTION invoice_obligation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an invoice obligation cannot be removed (%)', OLD.obligation_id USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.invoice_id IS NOT NULL OR NEW.reconciled_at IS NOT NULL THEN
      RAISE EXCEPTION 'an invoice obligation is recorded without an invoice (%)', NEW.obligation_id USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.obligation_id, NEW.allocation_id, NEW.liable_party_id, NEW.liable_side, NEW.opportunity_id, NEW.currency,
      NEW.fee_basis_amount, NEW.fee_amount_irr, NEW.fee_rate_percent, NEW.tariff_model, NEW.tariff_config_version_id,
      NEW.tier_determination_id, NEW.recorded_at)
     IS DISTINCT FROM
     (OLD.obligation_id, OLD.allocation_id, OLD.liable_party_id, OLD.liable_side, OLD.opportunity_id, OLD.currency,
      OLD.fee_basis_amount, OLD.fee_amount_irr, OLD.fee_rate_percent, OLD.tariff_model, OLD.tariff_config_version_id,
      OLD.tier_determination_id, OLD.recorded_at) THEN
    RAISE EXCEPTION 'the terms of an invoice obligation cannot change (%)', OLD.obligation_id USING ERRCODE = 'P0001';
  END IF;
  IF OLD.invoice_id IS NOT NULL AND (NEW.invoice_id, NEW.reconciled_at) IS DISTINCT FROM (OLD.invoice_id, OLD.reconciled_at) THEN
    RAISE EXCEPTION 'the invoice of an obligation is set once (%)', OLD.obligation_id USING ERRCODE = 'P0001';
  END IF;
  IF NEW.invoice_id IS NOT NULL AND OLD.invoice_id IS NULL AND NOT EXISTS (
       SELECT 1 FROM invoice i
        WHERE i.invoice_id = NEW.invoice_id AND i.allocation_id = NEW.allocation_id
          AND i.liable_side = NEW.liable_side AND i.liable_party_id = NEW.liable_party_id) THEN
    RAISE EXCEPTION 'the invoice of an obligation is the invoice of its allocation, side and party (%)', OLD.obligation_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invoice_obligation_delete_trg BEFORE DELETE ON invoice_obligation
  FOR EACH ROW EXECUTE FUNCTION invoice_obligation_guard();
CREATE TRIGGER invoice_obligation_insert_trg BEFORE INSERT ON invoice_obligation
  FOR EACH ROW EXECUTE FUNCTION invoice_obligation_guard();
CREATE TRIGGER invoice_obligation_update_trg BEFORE UPDATE ON invoice_obligation
  FOR EACH ROW EXECUTE FUNCTION invoice_obligation_guard();
CREATE TRIGGER invoice_obligation_no_truncate BEFORE TRUNCATE ON invoice_obligation
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
