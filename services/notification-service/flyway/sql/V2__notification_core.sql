-- Notification core: event inbox, operational incidents, delivery records and the
-- organizational operational contact registry (data-models.md §7).

CREATE TABLE event_inbox (
  event_id UUID PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE incident (
  incident_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('config_sync')),
  affected_service TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  stale_at TIMESTAMPTZ NULL,
  blocked_at TIMESTAMPTZ NULL,
  recovered_at TIMESTAMPTZ NULL,
  failure_started_at TIMESTAMPTZ NULL,
  applied_version_no BIGINT NOT NULL,
  applied_config_version_id UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX incident_open_idx ON incident (started_at DESC) WHERE recovered_at IS NULL;

CREATE TABLE operational_contact (
  contact_id UUID PRIMARY KEY,
  label TEXT NOT NULL,
  phone_cipher TEXT NULL,
  phone_index TEXT NULL,
  phone_masked TEXT NULL,
  phone_verified_at TIMESTAMPTZ NULL,
  email_cipher TEXT NULL,
  email_index TEXT NULL,
  email_masked TEXT NULL,
  email_verified_at TIMESTAMPTZ NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  row_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (phone_cipher IS NOT NULL OR email_cipher IS NOT NULL)
);
CREATE UNIQUE INDEX operational_contact_phone_uq ON operational_contact (phone_index) WHERE phone_index IS NOT NULL;
CREATE UNIQUE INDEX operational_contact_email_uq ON operational_contact (email_index) WHERE email_index IS NOT NULL;

CREATE TABLE recipient_group (
  group_id UUID PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE recipient_group_member (
  group_id UUID NOT NULL REFERENCES recipient_group (group_id),
  contact_id UUID NOT NULL REFERENCES operational_contact (contact_id),
  PRIMARY KEY (group_id, contact_id)
);

CREATE TABLE alert_route (
  event_type TEXT NOT NULL,
  group_id UUID NOT NULL REFERENCES recipient_group (group_id),
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'email')),
  PRIMARY KEY (event_type, group_id, channel)
);

CREATE TABLE notification_template (
  template_key TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'sms')),
  locale TEXT NOT NULL,
  version INT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'retired')),
  subject TEXT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (template_key, channel, locale, version)
);
CREATE UNIQUE INDEX notification_template_active_uq
  ON notification_template (template_key, channel, locale) WHERE status = 'active';

CREATE TABLE notification_record (
  notification_id UUID PRIMARY KEY,
  class TEXT NOT NULL CHECK (class IN ('critical', 'non_critical')),
  event_type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  incident_id TEXT NULL REFERENCES incident (incident_id),
  recipient_kind TEXT NOT NULL CHECK (recipient_kind IN ('account', 'operational_contact', 'admin_feed', 'none')),
  recipient_account_id UUID NULL,
  recipient_party_id UUID NULL,
  contact_id UUID NULL REFERENCES operational_contact (contact_id),
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'sms')),
  locale TEXT NOT NULL,
  template_version INT NOT NULL,
  subject TEXT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'accepted', 'delivered', 'failed', 'expired', 'unknown')),
  failure_code TEXT NULL,
  attempt_count INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  claimed_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  correlation_event_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((recipient_kind = 'operational_contact') = (contact_id IS NOT NULL)),
  CHECK ((recipient_kind = 'account') = (recipient_account_id IS NOT NULL))
);
CREATE UNIQUE INDEX notification_record_dedupe_uq ON notification_record
  (dedupe_key, channel, recipient_kind, COALESCE(contact_id, recipient_account_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX notification_record_due_idx ON notification_record (next_attempt_at) WHERE status = 'pending';
CREATE INDEX notification_record_status_idx ON notification_record (status, created_at);
CREATE INDEX notification_record_incident_idx ON notification_record (incident_id);

CREATE TABLE delivery_attempt (
  delivery_attempt_id UUID PRIMARY KEY,
  notification_id UUID NOT NULL REFERENCES notification_record (notification_id),
  attempt_no INT NOT NULL,
  provider TEXT NULL,
  provider_message_id TEXT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'refused', 'unknown', 'unavailable')),
  error_code TEXT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (notification_id, attempt_no)
);

CREATE TABLE communication_audit (
  audit_id UUID PRIMARY KEY,
  actor_operator_id UUID NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION communication_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'communication_audit is append-only';
END $$;
CREATE TRIGGER communication_audit_immutable BEFORE UPDATE OR DELETE ON communication_audit
  FOR EACH ROW EXECUTE FUNCTION communication_audit_append_only();

-- Initial Persian texts of the three synchronization alerts (D-157, D-171). They are
-- version 1 of ordinary templates: a later version replaces them without a release.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT t.template_key, c.channel, 'fa-IR', 1, 'active',
       CASE WHEN c.channel = 'sms' THEN NULL ELSE t.subject END, t.body
  FROM (VALUES
    ('config.sync_stale', 'هشدار: همگام‌سازی پیکربندی متوقف شده است',
     'همسو: سرویس {{service_name}} از {{since}} پیکربندی را همگام نکرده است. نسخهٔ فعال: {{version_no}}.'),
    ('config.sync_blocked', 'بحرانی: انتشار و فعال‌سازی متوقف شد',
     'همسو: سرویس {{service_name}} از {{since}} همگام نشده است. انتشار فرصت تازه و فعال‌سازی رقابت متوقف است. نسخهٔ فعال: {{version_no}}.'),
    ('config.sync_recovered', 'رفع شد: همگام‌سازی پیکربندی برقرار است',
     'همسو: همگام‌سازی سرویس {{service_name}} در {{since}} دوباره برقرار شد. نسخهٔ فعال: {{version_no}}.')
  ) AS t(template_key, subject, body)
 CROSS JOIN (VALUES ('in_app'), ('email'), ('sms')) AS c(channel);
