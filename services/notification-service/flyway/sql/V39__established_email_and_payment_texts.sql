-- The e-mail of N2 (D-336) uses the approved wording of the in-app notice (V27). The payment
-- texts: the withdrawal one is the fixed text of D-179, whose approval was for the invoice view
-- and authorizes no external notification, so its e-mail needs the owner's word; the
-- confirmation one was approved as the default on 2027-01-01.
-- All drafts: nothing is shown or sent until each is published in the Admin Panel.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES
  ('confirmation.established', 'email', 'fa-IR', 1, 'draft', 'معامله قطعی شد',
   'یکی از معاملات شما قطعی شد. مشخصات طرف مقابل و مرحلهٔ بعد را در حساب خود ببینید.'),
  ('payment.confirmed', 'in_app', 'fa-IR', 1, 'draft', 'پرداخت شما تأیید شد',
   'پرداخت کارمزد شما تأیید شد. وضعیت صورتحساب را در حساب خود ببینید.'),
  ('payment.withdrawn', 'in_app', 'fa-IR', 1, 'draft', 'لغو تأیید پرداخت',
   'تأیید قبلی پرداخت شما لغو شده و وضعیت صورتحساب براساس پرداخت‌های معتبر به‌روزرسانی شده است. برای پیگیری بیشتر با پشتیبانی سامانه تماس بگیرید.'),
  ('payment.withdrawn', 'email', 'fa-IR', 1, 'draft', 'لغو تأیید پرداخت',
   'تأیید قبلی پرداخت شما لغو شده و وضعیت صورتحساب براساس پرداخت‌های معتبر به‌روزرسانی شده است. برای پیگیری بیشتر با پشتیبانی سامانه تماس بگیرید.')
ON CONFLICT DO NOTHING;
