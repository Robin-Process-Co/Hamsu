-- TASK 15 owner policies (D-178). Forward-only; V1 to V7 are unchanged.

-- Templates: the version 1 texts were seeded active without approval of their wording.
UPDATE notification_template SET status = 'draft'
 WHERE status = 'active' AND published_at IS NULL;

-- Everyone who wrote any part of a draft; none of them may publish it.
ALTER TABLE notification_template ADD COLUMN editors UUID[] NOT NULL DEFAULT '{}';
UPDATE notification_template SET editors = ARRAY[created_by] WHERE created_by IS NOT NULL;

CREATE FUNCTION notification_template_published_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.published_at IS NULL THEN RETURN OLD; END IF;
  ELSIF OLD.published_at IS NULL
     OR (NEW.subject IS NOT DISTINCT FROM OLD.subject AND NEW.body = OLD.body
         AND NEW.published_at IS NOT DISTINCT FROM OLD.published_at
         AND NEW.published_by IS NOT DISTINCT FROM OLD.published_by
         AND NEW.editors = OLD.editors) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a published template version is immutable';
END $$;
CREATE TRIGGER notification_template_immutable BEFORE UPDATE OR DELETE ON notification_template
  FOR EACH ROW EXECUTE FUNCTION notification_template_published_immutable();

-- Proposed reminder wording, a draft until approved.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT 'config.sync_reminder', c.channel, 'fa-IR', 1, 'draft',
       CASE WHEN c.channel = 'sms' THEN NULL ELSE 'یادآوری: اختلال همگام‌سازی پیکربندی ادامه دارد' END,
       'همسو: اختلال همگام‌سازی سرویس {{service_name}} از {{since}} همچنان برقرار است. نسخهٔ فعال: {{version_no}}.'
  FROM (VALUES ('in_app'), ('email'), ('sms')) AS c(channel);

-- One reminder per incident, and the reason a queued alert was cancelled.
ALTER TABLE incident ADD COLUMN reminder_sent_at TIMESTAMPTZ NULL;
ALTER TABLE notification_record
  ADD COLUMN route_event_type TEXT NULL,
  ADD COLUMN cancelled_at TIMESTAMPTZ NULL;
UPDATE notification_record SET route_event_type = event_type WHERE recipient_kind = 'operational_contact';

-- One-time codes that prove a contact channel. Only a keyed hash of a code is stored.
CREATE TABLE contact_verification (
  verification_id UUID PRIMARY KEY,
  contact_id UUID NOT NULL REFERENCES operational_contact (contact_id),
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'email')),
  address_index TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  requested_by UUID NOT NULL,
  send_outcome TEXT NOT NULL DEFAULT 'queued',
  failed_attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  invalidated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX contact_verification_contact_idx ON contact_verification (contact_id, channel, created_at DESC);

-- Retention: holds that stop deletion, and the record of each cleanup.
CREATE TABLE retention_hold (
  hold_id UUID PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('notification', 'incident', 'ticket')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  released_at TIMESTAMPTZ NULL
);
CREATE INDEX retention_hold_target_idx ON retention_hold (target_type, target_id) WHERE released_at IS NULL;

CREATE TABLE retention_run (
  run_id UUID PRIMARY KEY,
  policy TEXT NOT NULL CHECK (policy IN ('delivery', 'support')),
  cutoff TIMESTAMPTZ NOT NULL,
  deleted INT NOT NULL,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX notification_record_terminal_idx ON notification_record (updated_at)
  WHERE status IN ('accepted', 'delivered', 'failed', 'expired', 'cancelled');

-- Support: resolution and closure times, unread positions, organization scope, history.
ALTER TABLE customer_ticket
  ADD COLUMN organization_ref UUID NULL,
  ADD COLUMN resolved_at TIMESTAMPTZ NULL,
  ADD COLUMN closed_at TIMESTAMPTZ NULL;
UPDATE customer_ticket SET resolved_at = updated_at WHERE status IN ('resolved', 'closed');
UPDATE customer_ticket SET closed_at = updated_at WHERE status = 'closed';
CREATE INDEX customer_ticket_closed_idx ON customer_ticket (closed_at) WHERE status = 'closed';

CREATE TABLE customer_ticket_history (
  history_id UUID PRIMARY KEY,
  ticket_id UUID NOT NULL REFERENCES customer_ticket (ticket_id),
  action TEXT NOT NULL CHECK (action IN ('assign', 'status', 'reopen', 'access_grant', 'access_revoke')),
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('customer', 'operator')),
  actor_id UUID NOT NULL,
  from_status TEXT NULL,
  to_status TEXT NULL,
  subject_id UUID NULL,
  reason TEXT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX customer_ticket_history_idx ON customer_ticket_history (ticket_id, occurred_at);

-- The last message each reader has seen: per account or operator, not per ticket.
CREATE TABLE support_ticket_read (
  ticket_id UUID NOT NULL REFERENCES customer_ticket (ticket_id),
  reader_id UUID NOT NULL,
  seq BIGINT NOT NULL,
  PRIMARY KEY (ticket_id, reader_id)
);

-- Explicit access to one organization ticket. It never outlives representation: each request
-- asks the identity owner again.
CREATE TABLE support_ticket_access (
  ticket_id UUID NOT NULL REFERENCES customer_ticket (ticket_id),
  account_id UUID NOT NULL,
  granted_by UUID NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  revoked_at TIMESTAMPTZ NULL,
  PRIMARY KEY (ticket_id, account_id)
);

-- Attachments: what was declared and verified, the scan schedule and its history.
ALTER TABLE support_attachment
  ADD COLUMN file_name TEXT NOT NULL DEFAULT 'attachment',
  ADD COLUMN content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  ADD COLUMN signature_version TEXT NULL,
  ADD COLUMN rescan_claimed_at TIMESTAMPTZ NULL;

CREATE TABLE support_attachment_scan (
  scan_id UUID PRIMARY KEY,
  attachment_id UUID NOT NULL REFERENCES support_attachment (attachment_id),
  verdict TEXT NOT NULL CHECK (verdict IN ('clean', 'infected', 'error')),
  signature_version TEXT NULL,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_attachment_scan_idx ON support_attachment_scan (attachment_id, scanned_at);

-- At most two uploads of an account at once, across sessions and instances.
CREATE TABLE support_upload_slot (
  slot_id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX support_upload_slot_account_idx ON support_upload_slot (account_id);

-- Written by each delivery cycle, read by the status endpoint that an outside monitor asks.
CREATE TABLE worker_heartbeat (
  worker TEXT PRIMARY KEY,
  beat_at TIMESTAMPTZ NOT NULL
);
