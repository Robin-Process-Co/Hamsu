-- Who wrote and who activated a template version. Version 1 texts came with V2 and have neither.
ALTER TABLE notification_template
  ADD COLUMN created_by UUID NULL,
  ADD COLUMN published_by UUID NULL,
  ADD COLUMN published_at TIMESTAMPTZ NULL;
