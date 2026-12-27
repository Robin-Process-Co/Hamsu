-- A queued failure alert can be cancelled after recovery. The row and its attempts stay.
ALTER TABLE notification_record DROP CONSTRAINT notification_record_status_check;
ALTER TABLE notification_record ADD CONSTRAINT notification_record_status_check
  CHECK (status IN ('pending', 'sending', 'accepted', 'delivered', 'failed', 'expired', 'unknown', 'cancelled'));
