-- Proposed Persian in-app texts of the identity verification notices (OD-123, before the owner).
-- They are drafts: nothing is shown with them until each is approved and published.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT t.template_key, 'in_app', 'fa-IR', 1, 'draft', t.subject, t.body
  FROM (VALUES
    ('identity.verification_under_review', 'مدارک دریافت شد',
     'مدارک احراز هویت شما دریافت شد و در حال بررسی است.'),
    ('identity.verification_approved', 'احراز هویت تأیید شد',
     'احراز هویت شما تأیید شد.'),
    ('identity.verification_correction', 'اصلاح لازم است',
     'برای تکمیل احراز هویت، اصلاحی لازم است. جزئیات و گام بعد را در حساب خود ببینید.'),
    ('identity.verification_rejected', 'احراز هویت تأیید نشد',
     'احراز هویت شما تأیید نشد. دلیل و امکان اقدام دوباره را در حساب خود ببینید.'),
    ('identity.representative_added', 'نمایندگی شما ثبت شد',
     'شما به‌عنوان نمایندهٔ شرکت در همسو تأیید شدید.'),
    ('identity.representative_removed', 'نمایندگی شما پایان یافت',
     'نمایندگی شما برای شرکت در همسو پایان یافت.'),
    ('identity.passport_expiring', 'یادآوری اعتبار گذرنامه',
     'از اعتبار گذرنامهٔ ثبت‌شدهٔ شما {{days}} روز مانده است. پیش از پایان آن، گذرنامهٔ معتبر را در حساب خود ثبت کنید.')
  ) AS t(template_key, subject, body);
