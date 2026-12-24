-- Alert wording approved by the owner on 2026-12-25 (D-178). The approval covers the bodies
-- only: the versions stay drafts until an authorized operator publishes them. Subjects are
-- carried over from the earlier drafts and are not approved.
CREATE TEMPORARY TABLE approved_text (template_key TEXT PRIMARY KEY, body TEXT NOT NULL) ON COMMIT DROP;
INSERT INTO approved_text VALUES
    ('config.sync_stale', 'همسو: همگام‌سازی تنظیمات سرویس {{service_name}} از {{started_at}} با مشکل مواجه شده است. آخرین نسخه معتبر: {{version_no}}.'),
    ('config.sync_blocked', 'همسو: به دلیل تداوم اختلال در همگام‌سازی تنظیمات سرویس {{service_name}}، انتشار فرصت‌های جدید و فعال‌سازی رقابت‌ها موقتاً متوقف شده است. آخرین نسخه معتبر: {{version_no}}.'),
    ('config.sync_reminder', 'همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} که از {{started_at}} آغاز شده، همچنان ادامه دارد. لطفاً وضعیت سرویس را بررسی کنید.'),
    ('config.sync_recovered', 'همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} در {{recovered_at}} برطرف شد. نسخه معتبر فعلی: {{version_no}}.');

WITH replaced AS (
  UPDATE notification_template t SET status = 'retired'
    FROM approved_text a
   WHERE t.template_key = a.template_key AND t.locale = 'fa-IR' AND t.status = 'draft'
  RETURNING t.template_key, t.channel, t.subject, t.version
)
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT r.template_key, r.channel, 'fa-IR', r.version + 1, 'draft', r.subject, a.body
  FROM replaced r JOIN approved_text a USING (template_key);
