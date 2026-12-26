-- Payment confirmations and their withdrawals are append-only (V2, V3) against UPDATE and
-- DELETE. TRUNCATE was not covered. The guard is a trigger that runs with the caller's own
-- rights; it does not replace a runtime role without the TRUNCATE privilege.

CREATE FUNCTION payment_record_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% cannot be truncated', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER payment_confirmation_no_truncate BEFORE TRUNCATE ON payment_confirmation
  FOR EACH STATEMENT EXECUTE FUNCTION payment_record_no_truncate();
CREATE TRIGGER payment_confirmation_withdrawal_no_truncate BEFORE TRUNCATE ON payment_confirmation_withdrawal
  FOR EACH STATEMENT EXECUTE FUNCTION payment_record_no_truncate();
