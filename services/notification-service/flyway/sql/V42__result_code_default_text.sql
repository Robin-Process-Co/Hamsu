-- A proposed default text of the result-confirmation code (D-291), NOT approved by the owner, replaces
-- the draft of V26 unless an operator has already worked on that text. A draft: no code is sent until
-- a version is published.
WITH untouched AS (
  UPDATE notification_template SET status = 'retired'
   WHERE template_key = 'confirmation.code' AND channel = 'sms' AND locale = 'fa-IR' AND status = 'draft'
     AND cardinality(editors) = 0
  RETURNING version
)
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT 'confirmation.code', 'sms', 'fa-IR',
       1 + (SELECT MAX(version) FROM notification_template
             WHERE template_key = 'confirmation.code' AND channel = 'sms' AND locale = 'fa-IR'),
       'draft', NULL, E'همسو: کد تأیید نتیجهٔ رقابت: {{code}}\nاین کد را به کسی ندهید.'
  FROM untouched;
