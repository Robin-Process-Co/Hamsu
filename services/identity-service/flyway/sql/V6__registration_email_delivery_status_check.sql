-- D-133: constrain sending-status values (mechanism outcome only).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'registration_email_delivery_attempt_status_chk'
  ) THEN
    ALTER TABLE registration_email_delivery_attempt
      ADD CONSTRAINT registration_email_delivery_attempt_status_chk
      CHECK (status IN ('smtp_accepted', 'smtp_unconfigured', 'smtp_send_failed'));
  END IF;
END $$;
