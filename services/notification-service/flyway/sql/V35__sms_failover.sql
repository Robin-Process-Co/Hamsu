-- Automatic failover to the second SMS provider (D-358). Off until an administrator turns it on.
CREATE TABLE sms_failover (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  row_version INT NOT NULL DEFAULT 1,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO sms_failover DEFAULT VALUES;

-- The provider a definitely failed send goes to, once, and why.
ALTER TABLE notification_record ADD COLUMN failover_to TEXT NULL, ADD COLUMN failover_reason TEXT NULL;
ALTER TABLE sms_access_code_send ADD COLUMN provider TEXT NULL, ADD COLUMN failover_reason TEXT NULL;
