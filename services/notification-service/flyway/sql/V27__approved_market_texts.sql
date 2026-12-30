-- Persian wording of the marketplace notices approved by the owner on 2026-12-30 (OD-077). The
-- versions stay drafts until an operator publishes each under the two-person rule. The text of
-- an established deal replaces the earlier in-app draft only: that notice has no SMS.
CREATE TEMPORARY TABLE approved_text (template_key TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL) ON COMMIT DROP;
INSERT INTO approved_text VALUES
    ('market.opportunity_approved', 'فرصت شما تأیید شد',
     'فرصتی که برای بررسی فرستادید تأیید شد. جزئیات را در حساب خود ببینید.'),
    ('market.opportunity_rejected', 'فرصت شما رد شد',
     'فرصتی که برای بررسی فرستادید رد شد. دلیل: {{reason}}'),
    ('market.opportunity_cancelled', 'فرصت لغو شد',
     'یکی از فرصت‌هایی که در آن حضور دارید لغو شد. جزئیات را در حساب خود ببینید.'),
    ('market.offer_invalidated', 'پیشنهاد شما باطل شد',
     'یکی از پیشنهادهای شما دیگر معتبر نیست. دلیل را در حساب خود ببینید.'),
    ('market.autobid_stopped', 'پیشنهاددهی خودکار متوقف شد',
     'پیشنهاددهی خودکار شما در یکی از رقابت‌ها متوقف شد. در صورت تمایل، پیشنهاد خود را بررسی کنید.'),
    ('market.autobid_suspended', 'پیشنهاددهی خودکار موقتاً متوقف است',
     'پیشنهاددهی خودکار شما در یکی از رقابت‌ها موقتاً متوقف شده است.'),
    ('market.autobid_resumed', 'پیشنهاددهی خودکار از سر گرفته شد',
     'پیشنهاددهی خودکار شما دوباره فعال است.'),
    ('market.allocation_selected', 'شما برندهٔ مشروط شده‌اید',
     'بخشی از یک فرصت به‌طور مشروط به شما اختصاص یافت. تا {{deadline}} در حساب خود پاسخ دهید.'),
    ('market.reserve_invited', 'نوبت ذخیرهٔ شما رسید',
     'به‌عنوان برندهٔ ذخیره دعوت شده‌اید. تا {{deadline}} در حساب خود پاسخ دهید.'),
    ('market.allocation_released', 'تخصیص آزاد شد',
     'تخصیصی که برای شما ثبت شده بود آزاد شد. جزئیات را در حساب خود ببینید.'),
    ('market.allocation_confirmed', 'برنده پذیرش خود را ثبت کرد',
     'یکی از تخصیص‌های فرصت شما پذیرفته شد. مرحلهٔ بعد را در حساب خود ببینید.'),
    ('market.competition_no_winner', 'رقابت بدون برنده بسته شد',
     'رقابت فرصت شما پایان یافت و برنده‌ای تعیین نشد.'),
    ('market.remainder_not_published', 'باقی‌مانده منتشر نشد',
     'باقی‌ماندهٔ فرصت شما به‌صورت خودکار منتشر نشد. می‌توانید فرصت تازه‌ای با شرایط مناسب ثبت کنید.'),
    ('confirmation.established', 'معامله قطعی شد',
     'یکی از معاملات شما قطعی شد. مشخصات طرف مقابل و مرحلهٔ بعد را در حساب خود ببینید.');

UPDATE notification_template t SET status = 'retired'
  FROM approved_text a
 WHERE t.template_key = a.template_key AND t.channel = 'in_app' AND t.locale = 'fa-IR' AND t.status = 'draft';

INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT a.template_key, 'in_app', 'fa-IR',
       1 + COALESCE((SELECT MAX(t.version) FROM notification_template t
                      WHERE t.template_key = a.template_key AND t.channel = 'in_app' AND t.locale = 'fa-IR'), 0),
       'draft', a.subject, a.body
  FROM approved_text a;
