-- The provider a send was claimed for, so that a send interrupted by a restart is reconciled
-- with that provider and no other.
ALTER TABLE notification_record ADD COLUMN claimed_provider TEXT NULL;
