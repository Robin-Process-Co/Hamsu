-- Proposed Persian texts of the dual confirmation of an allocation (D-291), as SMS and in-app.
-- They are drafts: nothing is sent or shown until one is approved and published in the Admin Panel.
-- No text names a counterparty.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT t.template_key, c.channel, 'fa-IR', 1, 'draft', CASE WHEN c.channel = 'sms' THEN NULL ELSE t.subject END,
       CASE WHEN c.channel = 'sms' THEN 'همسو: ' || t.body ELSE t.body END
  FROM (VALUES
    ('confirmation.result_organizer', 'اعلام نتیجهٔ رقابت',
     'نتیجهٔ رقابت شما اعلام شد. تا {{deadline}} در داشبورد تأیید کنید.'),
    ('confirmation.result_winner', 'برنده شدن پیشنهاد',
     'پیشنهاد شما برنده شد. تا {{deadline}} در داشبورد تأیید کنید.'),
    ('confirmation.awaiting_you', 'در انتظار تأیید شما',
     'طرف دیگر تأیید کرد. برای انجام معامله، تا {{deadline}} تأیید کنید.'),
    ('confirmation.established', 'ثبت معامله',
     'هر دو طرف تأیید کردند و معامله ثبت شد. جزئیات در داشبورد.'),
    ('confirmation.lapsed', 'پایان مهلت تأیید',
     'مهلت تأیید پایان یافت و معامله انجام نشد. جزئیات در داشبورد.'),
    ('confirmation.suspended', 'ارجاع به مدیریت',
     'تأیید در مهلت کامل نشد و موضوع برای بررسی به مدیریت ارجاع شد.'),
    ('confirmation.deadline_extended', 'تمدید مهلت تأیید',
     'به‌دلیل اختلال تأییدشده، مهلت تأیید تا {{deadline}} تمدید شد.')
  ) AS t(template_key, subject, body)
 CROSS JOIN (VALUES ('sms'), ('in_app')) AS c(channel);
