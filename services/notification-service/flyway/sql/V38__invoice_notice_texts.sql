-- Persian wording of the notice of an issued invoice, approved by the owner on 2027-01-01 as the
-- default. Drafts, editable in the Admin Panel: nothing is shown or sent until each is published.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body)
SELECT 'invoice.issued', t.channel, 'fa-IR', 1, 'draft', 'صدور صورتحساب کارمزد',
       'صورتحساب کارمزد شمارهٔ {{number}} برای شما صادر شد. برای مشاهده وارد حساب کاربری خود شوید.'
  FROM (VALUES ('in_app'), ('email')) AS t(channel)
ON CONFLICT DO NOTHING;
