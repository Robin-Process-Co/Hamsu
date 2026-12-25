-- The 900-second notice of an outage that restricts nothing (competition-service). Wording
-- approved by the owner on 2026-12-25 (D-178). Drafts: publication is a separate step.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES
  ('config.sync_blocked.unrestricted', 'in_app', 'fa-IR', 1, 'draft', 'اختلال پایدار در همگام‌سازی تنظیمات سرویس رقابت‌ها', 'همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۹۰۰ ثانیه با اختلال مواجه شده است. این رخداد به‌خودی‌خود موجب اعمال محدودیت عملیاتی در سرویس رقابت‌ها نمی‌شود. بررسی علت اختلال و بازیابی همگام‌سازی معتبر ضروری است.'),
  ('config.sync_blocked.unrestricted', 'email', 'fa-IR', 1, 'draft', 'اختلال پایدار در همگام‌سازی تنظیمات سرویس رقابت‌ها', 'همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۹۰۰ ثانیه با اختلال مواجه شده است. این رخداد به‌خودی‌خود موجب اعمال محدودیت عملیاتی در سرویس رقابت‌ها نمی‌شود. بررسی علت اختلال و بازیابی همگام‌سازی معتبر ضروری است.'),
  ('config.sync_blocked.unrestricted', 'sms', 'fa-IR', 1, 'draft', NULL, 'همسو: همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۱۵ دقیقه با اختلال مواجه شده است. این اختلال به‌خودی‌خود موجب توقف رقابت‌های جاری نمی‌شود. بررسی فنی ضروری است.');

-- The text a record was made from, where it differs from its event type.
ALTER TABLE notification_record ADD COLUMN template_key TEXT NULL;
