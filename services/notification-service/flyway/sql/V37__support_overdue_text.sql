-- The escalation text of an overdue first response (OD-114, D-335), as a draft: nothing is sent until an
-- authorized operator publishes it (D-352). The subject is a proposal.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT 'support.response_overdue', c.channel, 'fa-IR', 1, 'draft',
       CASE WHEN c.channel = 'sms' THEN NULL ELSE 'مهلت پاسخ پشتیبانی گذشته است' END,
       'مهلت پاسخ یک درخواست پشتیبانی ({{reference}}) گذشته است. در پنل مدیریت بررسی کنید.'
  FROM (VALUES ('in_app'), ('email'), ('sms')) AS c(channel)
ON CONFLICT DO NOTHING;
