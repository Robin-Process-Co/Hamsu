-- The central audit record (data-models.md §8.1; Decisions D-070, D-107, D-116). One row per audited action,
-- written once from `audit.recorded` (audit-log.md §12.5). Append-only: the migration itself refuses UPDATE,
-- DELETE and TRUNCATE; a correction is a new row that names the earlier one. `archived` and `archived_at`
-- stay as they are written until the archive (D-101) is built with a migration of its own.

CREATE TABLE audit_record (
  -- The id of the event that stated the record: a repeated delivery finds its own row.
  audit_id               UUID PRIMARY KEY,
  "timestamp"            TIMESTAMPTZ NOT NULL,
  actor_id               TEXT NOT NULL CHECK (btrim(actor_id) <> ''),
  role                   TEXT NULL,
  action                 TEXT NOT NULL CHECK (btrim(action) <> ''),
  target_resource_id     TEXT NULL,
  ip_address             TEXT NULL,
  status                 TEXT NOT NULL CHECK (btrim(status) <> ''),
  justification          TEXT NULL,
  correction_of_audit_id UUID NULL REFERENCES audit_record (audit_id),
  config_version_id      UUID NULL,
  correlation_event_id   UUID NULL,
  frozen_snapshot        JSONB NOT NULL CHECK (jsonb_typeof(frozen_snapshot) = 'object'),
  archived               BOOLEAN NOT NULL DEFAULT FALSE,
  archived_at            TIMESTAMPTZ NULL,
  CONSTRAINT audit_record_corrects_another CHECK (correction_of_audit_id <> audit_id)
);

CREATE INDEX audit_record_timestamp_idx ON audit_record ("timestamp");
CREATE INDEX audit_record_actor_idx ON audit_record (actor_id, "timestamp");
CREATE INDEX audit_record_action_idx ON audit_record (action, "timestamp");
CREATE INDEX audit_record_target_idx ON audit_record (target_resource_id);
CREATE INDEX audit_record_archived_idx ON audit_record (archived, "timestamp");

CREATE FUNCTION audit_record_is_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_record is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER audit_record_no_change BEFORE UPDATE OR DELETE ON audit_record
  FOR EACH ROW EXECUTE FUNCTION audit_record_is_permanent();
CREATE TRIGGER audit_record_no_truncate BEFORE TRUNCATE ON audit_record
  FOR EACH STATEMENT EXECUTE FUNCTION audit_record_is_permanent();
