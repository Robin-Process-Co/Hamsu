-- Proposed Persian texts of the notice of an issued invoice. Drafts: nothing is shown or sent
-- with them until each is approved and published in the Admin Panel.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT 'invoice.issued', t.channel, 'fa-IR', 1, 'draft', 'صدور صورتحساب کارمزد',
       'صورتحساب کارمزد شمارهٔ {{number}} برای شما صادر شد. برای مشاهده وارد حساب کاربری خود شوید.'
  FROM (VALUES ('in_app'), ('email')) AS t(channel);
