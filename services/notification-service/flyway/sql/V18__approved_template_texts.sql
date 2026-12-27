-- Texts approved by the owner as proposed in T15-communications 2A (REQ-47, amendment of
-- D-178). Drafts: publication stays a separate step by a second operator, and sends stay off.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES
  ('config.sync_blocked.unknown', 'in_app', 'fa-IR', 1, 'draft', 'اختلال پایدار در همگام‌سازی تنظیمات', 'همسو: همگام‌سازی تنظیمات سرویس {{service_name}} بیش از ۱۵ دقیقه با اختلال مواجه شده است. وضعیت محدودیت عملیاتی مشخص نیست. بررسی فنی ضروری است.'),
  ('config.sync_blocked.unknown', 'email', 'fa-IR', 1, 'draft', 'اختلال پایدار در همگام‌سازی تنظیمات', 'همسو: همگام‌سازی تنظیمات سرویس {{service_name}} بیش از ۱۵ دقیقه با اختلال مواجه شده است. وضعیت محدودیت عملیاتی مشخص نیست. بررسی فنی ضروری است.'),
  ('config.sync_blocked.unknown', 'sms', 'fa-IR', 1, 'draft', NULL, 'همسو: همگام‌سازی تنظیمات سرویس {{service_name}} بیش از ۱۵ دقیقه با اختلال مواجه شده است. وضعیت محدودیت عملیاتی مشخص نیست. بررسی فنی ضروری است.'),
  ('config.sync_stale', 'in_app', 'en-US', 1, 'draft', 'Warning: configuration synchronization is failing', 'Hamsu: configuration synchronization of {{service_name}} has been failing since {{started_at}}. Last valid version: {{version_no}}.'),
  ('config.sync_stale', 'email', 'en-US', 1, 'draft', 'Warning: configuration synchronization is failing', 'Hamsu: configuration synchronization of {{service_name}} has been failing since {{started_at}}. Last valid version: {{version_no}}.'),
  ('config.sync_stale', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: configuration synchronization of {{service_name}} has been failing since {{started_at}}. Last valid version: {{version_no}}.'),
  ('config.sync_blocked', 'in_app', 'en-US', 1, 'draft', 'Critical: publication and activation stopped', 'Hamsu: because synchronization of {{service_name}} keeps failing, publication of new opportunities and activation of competitions are temporarily stopped. Last valid version: {{version_no}}.'),
  ('config.sync_blocked', 'email', 'en-US', 1, 'draft', 'Critical: publication and activation stopped', 'Hamsu: because synchronization of {{service_name}} keeps failing, publication of new opportunities and activation of competitions are temporarily stopped. Last valid version: {{version_no}}.'),
  ('config.sync_blocked', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: because synchronization of {{service_name}} keeps failing, publication of new opportunities and activation of competitions are temporarily stopped. Last valid version: {{version_no}}.'),
  ('config.sync_blocked.publication', 'in_app', 'en-US', 1, 'draft', 'New opportunity publication temporarily stopped', 'Because synchronization of valid settings has failed for more than 900 seconds, publication of new opportunities is temporarily stopped. Technical review and recovery are required.'),
  ('config.sync_blocked.publication', 'email', 'en-US', 1, 'draft', 'New opportunity publication temporarily stopped', 'Because synchronization of valid settings has failed for more than 900 seconds, publication of new opportunities is temporarily stopped. Technical review and recovery are required.'),
  ('config.sync_blocked.publication', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: publication of new opportunities is temporarily stopped because of a persistent synchronization failure.'),
  ('config.sync_blocked.activation', 'in_app', 'en-US', 1, 'draft', 'New competition activation temporarily stopped', 'Because synchronization of valid settings has failed for more than 900 seconds, activation of new competitions is temporarily stopped. Technical review and recovery are required.'),
  ('config.sync_blocked.activation', 'email', 'en-US', 1, 'draft', 'New competition activation temporarily stopped', 'Because synchronization of valid settings has failed for more than 900 seconds, activation of new competitions is temporarily stopped. Technical review and recovery are required.'),
  ('config.sync_blocked.activation', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: activation of new competitions is temporarily stopped because of a persistent synchronization failure.'),
  ('config.sync_blocked.unrestricted', 'in_app', 'en-US', 1, 'draft', 'Persistent synchronization failure in the competition service', 'Configuration synchronization of the competition service has failed for more than 900 seconds. This event itself applies no operational restriction there. The cause must be reviewed and valid synchronization restored.'),
  ('config.sync_blocked.unrestricted', 'email', 'en-US', 1, 'draft', 'Persistent synchronization failure in the competition service', 'Configuration synchronization of the competition service has failed for more than 900 seconds. This event itself applies no operational restriction there. The cause must be reviewed and valid synchronization restored.'),
  ('config.sync_blocked.unrestricted', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: configuration synchronization of the competition service has failed for more than 15 minutes. This alone stops no running competition. Technical review is required.'),
  ('config.sync_blocked.unknown', 'in_app', 'en-US', 1, 'draft', 'Persistent configuration synchronization failure', 'Hamsu: configuration synchronization of {{service_name}} has failed for more than 15 minutes. Whether operations are restricted is unknown. Technical review is required.'),
  ('config.sync_blocked.unknown', 'email', 'en-US', 1, 'draft', 'Persistent configuration synchronization failure', 'Hamsu: configuration synchronization of {{service_name}} has failed for more than 15 minutes. Whether operations are restricted is unknown. Technical review is required.'),
  ('config.sync_blocked.unknown', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: configuration synchronization of {{service_name}} has failed for more than 15 minutes. Whether operations are restricted is unknown. Technical review is required.'),
  ('config.sync_reminder', 'in_app', 'en-US', 1, 'draft', 'Reminder: synchronization failure continues', 'Hamsu: synchronization of {{service_name}}, failing since {{started_at}}, is still failing. Please check the service.'),
  ('config.sync_reminder', 'email', 'en-US', 1, 'draft', 'Reminder: synchronization failure continues', 'Hamsu: synchronization of {{service_name}}, failing since {{started_at}}, is still failing. Please check the service.'),
  ('config.sync_reminder', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: synchronization of {{service_name}}, failing since {{started_at}}, is still failing. Please check the service.'),
  ('config.sync_recovered', 'in_app', 'en-US', 1, 'draft', 'Resolved: configuration synchronization restored', 'Hamsu: the synchronization failure of {{service_name}} was resolved at {{recovered_at}}. Current valid version: {{version_no}}.'),
  ('config.sync_recovered', 'email', 'en-US', 1, 'draft', 'Resolved: configuration synchronization restored', 'Hamsu: the synchronization failure of {{service_name}} was resolved at {{recovered_at}}. Current valid version: {{version_no}}.'),
  ('config.sync_recovered', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: the synchronization failure of {{service_name}} was resolved at {{recovered_at}}. Current valid version: {{version_no}}.');

-- The verification e-mail had no approved subject; its body is unchanged.
WITH replaced AS (
  UPDATE notification_template SET status = 'retired'
   WHERE template_key = 'contact.verification' AND channel = 'email' AND status = 'draft' AND created_by IS NULL
  RETURNING locale, version, body
)
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT 'contact.verification', 'email', locale, version + 1, 'draft',
       CASE locale WHEN 'fa-IR' THEN 'کد تأیید همسو' ELSE 'Hamsu verification code' END, body
  FROM replaced;
