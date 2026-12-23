-- Decision D-155: the fee conditions announced with an opportunity are bound when it is
-- published and never change afterwards. They are a copy of published configuration with
-- the version they came from, not a second source of configuration.
ALTER TABLE opportunity
  ADD COLUMN fee_conditions        JSONB NULL,
  ADD COLUMN fee_config_version_id UUID NULL,
  ADD CONSTRAINT opportunity_fee_conditions_pair
    CHECK ((fee_conditions IS NULL) = (fee_config_version_id IS NULL));

CREATE FUNCTION opportunity_fee_conditions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.fee_conditions IS NOT NULL AND (
       NEW.fee_conditions IS DISTINCT FROM OLD.fee_conditions
    OR NEW.fee_config_version_id IS DISTINCT FROM OLD.fee_config_version_id) THEN
    RAISE EXCEPTION 'fee conditions of opportunity % are bound and cannot change', OLD.opportunity_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER opportunity_fee_conditions_guard_trg
  BEFORE UPDATE ON opportunity
  FOR EACH ROW EXECUTE FUNCTION opportunity_fee_conditions_guard();

-- Decision D-157: when the operators were told that synchronization is stale or blocking.
-- Kept in the database so a restart neither repeats nor loses an alert.
ALTER TABLE config_sync_state
  ADD COLUMN stale_alerted_at   TIMESTAMPTZ NULL,
  ADD COLUMN blocked_alerted_at TIMESTAMPTZ NULL;
