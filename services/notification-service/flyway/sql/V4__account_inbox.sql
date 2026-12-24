-- In-app inbox of Main accounts (data-models.md §7.3).
CREATE TABLE in_app_inbox_item (
  inbox_item_id UUID PRIMARY KEY,
  notification_id UUID NOT NULL UNIQUE REFERENCES notification_record (notification_id),
  recipient_account_id UUID NOT NULL,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX in_app_inbox_item_account_idx ON in_app_inbox_item (recipient_account_id, created_at DESC, inbox_item_id);
CREATE INDEX in_app_inbox_item_unread_idx ON in_app_inbox_item (recipient_account_id) WHERE read_at IS NULL;
