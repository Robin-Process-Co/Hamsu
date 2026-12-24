-- Wording approved by the owner on 2026-12-25 for draft registration only (D-178).
-- No email subject is approved for the verification code.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES
  ('config.sync_blocked.publication', 'in_app', 'fa-IR', 1, 'draft', 'توقف موقت انتشار فرصت‌های جدید', 'به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، انتشار فرصت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است.'),
  ('config.sync_blocked.publication', 'email', 'fa-IR', 1, 'draft', 'توقف موقت انتشار فرصت‌های جدید', 'به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، انتشار فرصت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است.'),
  ('config.sync_blocked.publication', 'sms', 'fa-IR', 1, 'draft', NULL, 'همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، انتشار فرصت‌های جدید موقتاً متوقف شده است.'),
  ('config.sync_blocked.activation', 'in_app', 'fa-IR', 1, 'draft', 'توقف موقت فعال‌سازی رقابت‌های جدید', 'به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است.'),
  ('config.sync_blocked.activation', 'email', 'fa-IR', 1, 'draft', 'توقف موقت فعال‌سازی رقابت‌های جدید', 'به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است.'),
  ('config.sync_blocked.activation', 'sms', 'fa-IR', 1, 'draft', NULL, 'همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است.'),
  ('contact.verification', 'sms', 'fa-IR', 1, 'draft', NULL, 'همسو: کد تأیید اطلاعات تماس سازمانی شما: {{code}}. این کد را در اختیار دیگران قرار ندهید.'),
  ('contact.verification', 'email', 'fa-IR', 1, 'draft', NULL, 'همسو: کد تأیید اطلاعات تماس سازمانی شما: {{code}}. این کد را در اختیار دیگران قرار ندهید.'),
  ('contact.verification', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: Your organizational contact verification code is {{code}}. Do not share this code with anyone.'),
  ('contact.verification', 'email', 'en-US', 1, 'draft', NULL, 'Hamsu: Your organizational contact verification code is {{code}}. Do not share this code with anyone.');

-- The event's restriction fields contradict each other or the contract.
ALTER TABLE incident ADD COLUMN restriction_unclear BOOLEAN NOT NULL DEFAULT false;
