-- One escalation record per ticket, target, level and due instant, so a repeat of the
-- worker adds nothing and a recounted target is recorded again. Nothing is sent yet:
-- the states other than 'not_enabled' belong to a delivery that is not built.
CREATE TABLE support_escalation (
  ticket_id UUID NOT NULL REFERENCES customer_ticket (ticket_id),
  target TEXT NOT NULL CHECK (target IN ('first_response', 'resolution')),
  level TEXT NOT NULL CHECK (level IN ('approaching', 'breached')),
  due_at TIMESTAMPTZ NOT NULL,
  policy_version INT NOT NULL REFERENCES support_policy_version (version),
  group_id UUID NULL REFERENCES recipient_group (group_id),
  notification_status TEXT NOT NULL DEFAULT 'not_enabled'
    CHECK (notification_status IN ('not_enabled', 'pending', 'delivered', 'failed')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (ticket_id, target, level, due_at)
);
