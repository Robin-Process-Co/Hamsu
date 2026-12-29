-- Proposed Persian in-app texts of the marketplace notices. They are drafts: nothing is shown
-- with them until each is approved and published in the Admin Panel.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT t.template_key, 'in_app', 'fa-IR', 1, 'draft', t.subject, t.body
  FROM (VALUES
    ('market.allocation_selected', 'انتخاب مشروط در رقابت',
     'پیشنهاد شما در یک رقابت به‌صورت مشروط انتخاب شد. مهلت پاسخ: {{deadline}}.'),
    ('market.reserve_invited', 'دعوت از فهرست ذخیره',
     'نوبت پیشنهاد ذخیرهٔ شما در یک رقابت رسیده است. مهلت پاسخ: {{deadline}}.'),
    ('market.allocation_confirmed', 'تأیید رزرو',
     'طرف منتخب در یکی از رقابت‌های شما رزرو خود را تأیید کرد.'),
    ('market.allocation_finalized', 'نهایی شدن تخصیص',
     'تخصیص مربوط به شما در یک رقابت نهایی شد.'),
    ('market.autobid_stopped', 'توقف پیشنهاد خودکار',
     'پیشنهاد خودکار شما در یک رقابت متوقف شد. پیشنهاد فعلی خود را بررسی کنید.'),
    ('market.opportunity_cancelled', 'لغو فرصت',
     'یکی از فرصت‌های شما را مدیریت سامانه لغو کرد.'),
    ('market.remainder_not_published', 'باقی‌مانده منتشر نشد',
     'باقی‌ماندهٔ مقدار یکی از فرصت‌های شما دوباره منتشر نشد.')
  ) AS t(template_key, subject, body);
