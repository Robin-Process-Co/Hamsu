-- Operational alerts as approved by the owner on 2026-12-30 (OD-114): acknowledgement and staged
-- escalation of critical alerts, the three recipient groups and the alert subjects.
ALTER TABLE incident ADD COLUMN acknowledged_at TIMESTAMPTZ NULL;
ALTER TABLE incident ADD COLUMN acknowledged_by UUID NULL;
ALTER TABLE incident ADD COLUMN escalation_stage INT NOT NULL DEFAULT 0;
ALTER TABLE incident ADD COLUMN escalated_at TIMESTAMPTZ NULL;
-- Incidents already open do not start an escalation on deployment.
UPDATE incident SET acknowledged_at = clock_timestamp() WHERE blocked_at IS NOT NULL AND recovered_at IS NULL;

-- Membership is added by name in the Admin Panel only: the groups start empty, so nothing is
-- sent until an operator adds a verified contact.
INSERT INTO recipient_group (group_id, name)
SELECT gen_random_uuid(), name
  FROM (VALUES ('technical-incidents'), ('restriction-operations'), ('support-escalation')) AS g(name)
ON CONFLICT (name) DO NOTHING;

INSERT INTO alert_route (event_type, group_id, channel)
SELECT r.event_type, g.group_id, c.channel
  FROM (VALUES ('technical-incidents', 'config.sync_stale'), ('technical-incidents', 'config.sync_blocked'),
               ('restriction-operations', 'config.sync_blocked')) AS r(name, event_type)
  JOIN recipient_group g ON g.name = r.name
 CROSS JOIN (VALUES ('sms'), ('email')) AS c(channel)
ON CONFLICT DO NOTHING;

-- The approved subjects, as new drafts with the text of the current draft. A draft that an operator
-- has written is left alone: a copy without its editors could be published by its writer alone.
CREATE TEMPORARY TABLE approved_subject (template_key TEXT PRIMARY KEY, subject TEXT NOT NULL) ON COMMIT DROP;
INSERT INTO approved_subject VALUES
    ('config.sync_stale', 'هشدار: همگام‌سازی پیکربندی متوقف شده است'),
    ('config.sync_blocked', 'بحرانی: انتشار و فعال‌سازی متوقف شد'),
    ('config.sync_reminder', 'یادآوری: اختلال همگام‌سازی پیکربندی ادامه دارد'),
    ('config.sync_recovered', 'رفع شد: همگام‌سازی پیکربندی برقرار است'),
    ('contact.verification', 'کد تأیید همسو');

WITH replaced AS (
  UPDATE notification_template t SET status = 'retired'
    FROM approved_subject a
   WHERE t.template_key = a.template_key AND t.locale = 'fa-IR' AND t.status = 'draft' AND t.channel <> 'sms' AND t.editors = '{}'
  RETURNING t.template_key, t.channel, t.body, a.subject
)
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT r.template_key, r.channel, 'fa-IR',
       1 + (SELECT MAX(t.version) FROM notification_template t
             WHERE t.template_key = r.template_key AND t.channel = r.channel AND t.locale = 'fa-IR'),
       'draft', r.subject, r.body
  FROM replaced r;
