-- The text of the mobile access-code SMS, approved by the owner (D-287). It is version 1 of an
-- ordinary template: a later version is drafted and published in the Admin Panel, without a release.
INSERT INTO notification_template (template_key, channel, locale, version, status, subject, body, published_at)
VALUES ('registration.access_code', 'sms', 'fa-IR', 1, 'active', NULL,
        E'همسو\nکد تأیید شماره موبایل: {{code}}\nاین کد را به کسی ندهید.', clock_timestamp());
