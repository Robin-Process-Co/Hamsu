-- Decision D-155: the fee conditions announced with an opportunity, copied from
-- `opportunity.published`. Allocation, reserve replacement and the signature deadline use
-- this copy; competition-service no longer reads these values from configuration.
ALTER TABLE competition_opportunity
  ADD COLUMN fee_conditions        JSONB NULL,
  ADD COLUMN fee_config_version_id UUID NULL,
  ADD CONSTRAINT competition_opportunity_fee_conditions_pair
    CHECK ((fee_conditions IS NULL) = (fee_config_version_id IS NULL));

CREATE FUNCTION competition_fee_conditions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.fee_conditions IS DISTINCT FROM OLD.fee_conditions
     OR NEW.fee_config_version_id IS DISTINCT FROM OLD.fee_config_version_id THEN
    RAISE EXCEPTION 'fee conditions of opportunity % are bound and cannot change', OLD.opportunity_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER competition_fee_conditions_guard_trg
  BEFORE UPDATE ON competition_opportunity
  FOR EACH ROW EXECUTE FUNCTION competition_fee_conditions_guard();

-- Decision D-157: when the operators were told that synchronization is stale or blocking.
ALTER TABLE config_sync_state
  ADD COLUMN stale_alerted_at   TIMESTAMPTZ NULL,
  ADD COLUMN blocked_alerted_at TIMESTAMPTZ NULL;
