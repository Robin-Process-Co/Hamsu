-- The code that confirms an announced result (D-291) is its own kind of code message.
ALTER TABLE sms_access_code_send ADD COLUMN kind TEXT NOT NULL DEFAULT 'access_code'
  CHECK (kind IN ('access_code', 'result_confirmation'));
-- Proposed text, a draft: without an approved and published version no code is sent.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
VALUES ('confirmation.code', 'sms', 'fa-IR', 1, 'draft', NULL,
        E'همسو\nکد تأیید نتیجهٔ رقابت: {{code}}\nاین کد را به کسی ندهید.');
