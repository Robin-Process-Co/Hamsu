-- Default texts, approved on 2027-01-01, of the fee-payment reminder and the overdue notice (D-033, D-289). Drafts only:
-- nothing sends them, and no reminder schedule is decided.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES
  ('fee.reminder', 'in_app', 'fa-IR', 1, 'draft', 'یادآوری پرداخت کارمزد', 'مهلت پرداخت کارمزد یکی از معاملات شما {{deadline}} است. وضعیت آن را در حساب خود ببینید.'),
  ('fee.reminder', 'email', 'fa-IR', 1, 'draft', 'یادآوری پرداخت کارمزد', 'مهلت پرداخت کارمزد یکی از معاملات شما {{deadline}} است. وضعیت آن را در حساب خود ببینید.'),
  ('fee.reminder', 'in_app', 'en-US', 1, 'draft', 'Fee payment reminder', 'The fee for one of your transactions is due by {{deadline}}. See its status in your account.'),
  ('fee.reminder', 'email', 'en-US', 1, 'draft', 'Fee payment reminder', 'The fee for one of your transactions is due by {{deadline}}. See its status in your account.'),
  ('fee.overdue', 'in_app', 'fa-IR', 1, 'draft', 'مهلت پرداخت کارمزد گذشته است', 'مهلت پرداخت کارمزد یکی از معاملات شما گذشته است. تا تسویهٔ همهٔ بدهی‌های سررسیدگذشته، فعالیت تجاری تازه ممکن نیست. وضعیت آن را در حساب خود ببینید.'),
  ('fee.overdue', 'email', 'fa-IR', 1, 'draft', 'مهلت پرداخت کارمزد گذشته است', 'مهلت پرداخت کارمزد یکی از معاملات شما گذشته است. تا تسویهٔ همهٔ بدهی‌های سررسیدگذشته، فعالیت تجاری تازه ممکن نیست. وضعیت آن را در حساب خود ببینید.'),
  ('fee.overdue', 'in_app', 'en-US', 1, 'draft', 'Fee payment is overdue', 'The payment period for the fee of one of your transactions has passed. New commercial activity is not possible until all overdue fees are settled. See its status in your account.'),
  ('fee.overdue', 'email', 'en-US', 1, 'draft', 'Fee payment is overdue', 'The payment period for the fee of one of your transactions has passed. New commercial activity is not possible until all overdue fees are settled. See its status in your account.')
ON CONFLICT DO NOTHING;
