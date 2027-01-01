-- English texts, approved as defaults on 2027-01-01, beside the Persian ones of the journey notices (D-230 item 3). Drafts:
-- delivery is still Persian, and nothing is shown or sent with these.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES
  ('confirmation.result_organizer', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: The result of your competition was announced. Confirm in your dashboard by {{deadline}}.'),
  ('confirmation.result_organizer', 'in_app', 'en-US', 1, 'draft', 'Competition result announced', 'The result of your competition was announced. Confirm in your dashboard by {{deadline}}.'),
  ('confirmation.result_winner', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: Your offer won. Confirm in your dashboard by {{deadline}}.'),
  ('confirmation.result_winner', 'in_app', 'en-US', 1, 'draft', 'Your offer won', 'Your offer won. Confirm in your dashboard by {{deadline}}.'),
  ('confirmation.awaiting_you', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: The other side confirmed. To complete the transaction, confirm by {{deadline}}.'),
  ('confirmation.awaiting_you', 'in_app', 'en-US', 1, 'draft', 'Awaiting your confirmation', 'The other side confirmed. To complete the transaction, confirm by {{deadline}}.'),
  ('confirmation.established', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: Both sides confirmed and the transaction was recorded. Details in your dashboard.'),
  ('confirmation.established', 'in_app', 'en-US', 1, 'draft', 'The transaction is final', 'One of your transactions is final. See the other party and the next step in your account.'),
  ('confirmation.established', 'email', 'en-US', 1, 'draft', 'The transaction is final', 'One of your transactions is final. See the other party and the next step in your account.'),
  ('confirmation.lapsed', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: The time to confirm ended and no transaction was made. Details in your dashboard.'),
  ('confirmation.lapsed', 'in_app', 'en-US', 1, 'draft', 'Confirmation time ended', 'The time to confirm ended and no transaction was made. Details in your dashboard.'),
  ('confirmation.suspended', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: Confirmation was not completed in time. The case was referred to the administrator.'),
  ('confirmation.suspended', 'in_app', 'en-US', 1, 'draft', 'Referred to the administrator', 'Confirmation was not completed in time. The case was referred to the administrator.'),
  ('confirmation.deadline_extended', 'sms', 'en-US', 1, 'draft', NULL, 'Hamsu: Because of a verified disruption, the confirmation deadline was extended to {{deadline}}.'),
  ('confirmation.deadline_extended', 'in_app', 'en-US', 1, 'draft', 'Confirmation deadline extended', 'Because of a verified disruption, the confirmation deadline was extended to {{deadline}}.'),
  ('invoice.issued', 'in_app', 'en-US', 1, 'draft', 'Fee invoice issued', 'Fee invoice number {{number}} was issued to you. Sign in to your account to see it.'),
  ('invoice.issued', 'email', 'en-US', 1, 'draft', 'Fee invoice issued', 'Fee invoice number {{number}} was issued to you. Sign in to your account to see it.'),
  ('payment.confirmed', 'in_app', 'en-US', 1, 'draft', 'Your payment was confirmed', 'Your fee payment was confirmed. See the invoice status in your account.'),
  ('payment.withdrawn', 'in_app', 'en-US', 1, 'draft', 'Payment confirmation withdrawn', 'Your previous payment confirmation has been withdrawn. The invoice status has been updated based on valid payments. Please contact support for further assistance.'),
  ('payment.withdrawn', 'email', 'en-US', 1, 'draft', 'Payment confirmation withdrawn', 'Your previous payment confirmation has been withdrawn. The invoice status has been updated based on valid payments. Please contact support for further assistance.')
ON CONFLICT DO NOTHING;
