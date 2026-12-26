-- Guards on committed financial records, for every role that can write them.
--
-- V9 made the ledger tables append-only against UPDATE and DELETE; TRUNCATE was not covered.
-- An invoice could be deleted, and its amounts could be changed after issuance. These guards
-- are triggers that run with the caller's own rights; no function here is SECURITY DEFINER.
-- They do not replace the restricted runtime role (no DELETE or TRUNCATE privilege on these
-- tables): a superuser can still disable a trigger, which is why a runtime service must not
-- connect as one.
--
-- Not covered here, on purpose: the status of an invoice (issued, debt_posted, settled, voided)
-- and its settlement times are changed by the service itself and their rules live there; and
-- the service's role may insert a ledger milestone, because the approved import does so.

CREATE FUNCTION financial_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% cannot be truncated', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER invoice_no_truncate BEFORE TRUNCATE ON invoice
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER invoice_settlement_no_truncate BEFORE TRUNCATE ON invoice_settlement
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER invoice_status_transition_no_truncate BEFORE TRUNCATE ON invoice_status_transition
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER volume_correction_no_truncate BEFORE TRUNCATE ON volume_correction
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER party_volume_entry_no_truncate BEFORE TRUNCATE ON party_volume_entry
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER party_tier_determination_no_truncate BEFORE TRUNCATE ON party_tier_determination
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();
CREATE TRIGGER volume_ledger_milestone_no_truncate BEFORE TRUNCATE ON volume_ledger_milestone
  FOR EACH STATEMENT EXECUTE FUNCTION financial_no_truncate();

-- An issued invoice is never removed, and what it states about the deal never changes.
CREATE FUNCTION invoice_record_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an issued invoice cannot be removed (%)', OLD.invoice_id USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.invoice_id, NEW.allocation_id, NEW.liable_party_id, NEW.liable_side, NEW.opportunity_id, NEW.currency,
      NEW.fee_basis_amount, NEW.fee_amount_irr, NEW.fee_rate_percent, NEW.tariff_model, NEW.tariff_config_version_id,
      NEW.tier_determination_id, NEW.issued_at, NEW.fx_rate, NEW.fx_fixation_at, NEW.fx_source)
     IS DISTINCT FROM
     (OLD.invoice_id, OLD.allocation_id, OLD.liable_party_id, OLD.liable_side, OLD.opportunity_id, OLD.currency,
      OLD.fee_basis_amount, OLD.fee_amount_irr, OLD.fee_rate_percent, OLD.tariff_model, OLD.tariff_config_version_id,
      OLD.tier_determination_id, OLD.issued_at, OLD.fx_rate, OLD.fx_fixation_at, OLD.fx_source) THEN
    RAISE EXCEPTION 'the party, amounts, rate, tariff and issuance time of an issued invoice cannot change (%)', OLD.invoice_id
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER invoice_record_delete_trg BEFORE DELETE ON invoice
  FOR EACH ROW EXECUTE FUNCTION invoice_record_guard();
CREATE TRIGGER invoice_record_update_trg BEFORE UPDATE ON invoice
  FOR EACH ROW EXECUTE FUNCTION invoice_record_guard();
