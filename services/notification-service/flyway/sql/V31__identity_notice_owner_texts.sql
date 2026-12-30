-- The identity notice titles and texts approved by the owner (OD-123), in-app and Persian.
-- They are drafts: nothing is shown with them until each is published by the two-person rule.
-- A draft that an operator has saved is left as it is.
CREATE TEMPORARY TABLE owner_identity_text (template_key TEXT, subject TEXT, body TEXT) ON COMMIT DROP;
INSERT INTO owner_identity_text (template_key, subject, body) VALUES
  ('identity.verification_under_review', 'مدارک شما دریافت شد',
   'مدارک احراز هویت شما با موفقیت دریافت شد و در حال بررسی است. نتیجه از طریق همین بخش به شما اطلاع داده خواهد شد.'),
  ('identity.verification_approved', 'احراز هویت با موفقیت انجام شد',
   'احراز هویت شما تأیید شد. اکنون می‌توانید از امکانات مرتبط با سطح دسترسی خود استفاده کنید.'),
  ('identity.verification_correction', 'نیاز به تکمیل یا اصلاح اطلاعات',
   'برای تکمیل فرایند احراز هویت، اصلاح یا تکمیل اطلاعات ضروری است. لطفاً جزئیات و اقدامات مورد نیاز را در حساب کاربری خود مشاهده کنید.'),
  ('identity.verification_rejected', 'احراز هویت تأیید نشد',
   'احراز هویت شما تأیید نشد. برای مشاهده دلیل و بررسی امکان ثبت درخواست مجدد، به بخش احراز هویت حساب کاربری خود مراجعه کنید.'),
  ('identity.representative_added', 'نمایندگی شما تأیید شد',
   'درخواست نمایندگی شما برای شرکت مربوطه در سامانه همسو تأیید شد.'),
  ('identity.representative_removed', 'پایان اعتبار نمایندگی',
   'نمایندگی شما برای شرکت مربوطه در سامانه همسو پایان یافته است. دسترسی‌های مرتبط با این نمایندگی غیرفعال شده‌اند.'),
  ('identity.passport_expiring', 'یادآوری پایان اعتبار گذرنامه',
   'تنها {{days}} روز تا پایان اعتبار گذرنامه ثبت‌شده شما باقی مانده است. لطفاً پیش از پایان اعتبار، اطلاعات گذرنامه معتبر خود را در حساب کاربری ثبت کنید.'),
  ('identity.passport_expired', 'پایان اعتبار گذرنامه',
   'اعتبار گذرنامه ثبت‌شده شما به پایان رسیده است. برای رفع محدودیت‌های مرتبط، لطفاً گذرنامه معتبر خود را ثبت کنید.'),
  ('identity.representative_change_received', 'دریافت درخواست تغییر نماینده',
   'درخواست تغییر نماینده شرکت دریافت شد و در حال بررسی است.'),
  ('identity.recheck_received', 'دریافت درخواست بررسی مجدد',
   'درخواست بررسی مجدد احراز هویت شما دریافت شد. نتیجه پس از بررسی اطلاع‌رسانی خواهد شد.'),
  ('identity.service_disrupted', 'اختلال موقت سرویس احراز هویت',
   'در حال حاضر سرویس احراز هویت با اختلال موقت مواجه است. لطفاً کمی بعد دوباره تلاش کنید.');

UPDATE notification_template t SET status = 'retired'
  FROM owner_identity_text o
 WHERE t.template_key = o.template_key AND t.channel = 'in_app' AND t.locale = 'fa-IR'
   AND t.status = 'draft' AND t.editors = '{}';

INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT o.template_key, 'in_app', 'fa-IR',
       COALESCE((SELECT MAX(t.version) FROM notification_template t
                  WHERE t.template_key = o.template_key AND t.channel = 'in_app' AND t.locale = 'fa-IR'), 0) + 1,
       'draft', o.subject, o.body
  FROM owner_identity_text o
 WHERE NOT EXISTS (SELECT 1 FROM notification_template t
                    WHERE t.template_key = o.template_key AND t.channel = 'in_app' AND t.locale = 'fa-IR' AND t.status = 'draft');
