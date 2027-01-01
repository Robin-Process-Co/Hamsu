-- What a queued message still asks for, so that it is not sent once that is answered or closed,
-- and which mails went to a test mailbox, so that they stay within their daily bound.
ALTER TABLE notification_record
  ADD COLUMN asks UUID[],
  ADD COLUMN test_recipient BOOLEAN NOT NULL DEFAULT false;
