-- D-208, TD-004 item 5: the record of a replay of one dead letter. It names the event and the hash of the
-- message, never its content. Both tables are append-only.

CREATE TABLE dead_letter_command (
  command_id     UUID PRIMARY KEY,
  queue          TEXT NOT NULL CHECK (queue LIKE '%.dlq'),
  event_id       UUID NOT NULL,
  event_type     TEXT NOT NULL CHECK (length(event_type) <= 100),
  aggregate_id   UUID NOT NULL,
  event_time     TIMESTAMPTZ NOT NULL,
  message_sha256 TEXT NOT NULL CHECK (message_sha256 ~ '^[0-9a-f]{64}$'),
  reason         TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 2000),
  requested_by   TEXT NOT NULL CHECK (requested_by <> ''),
  requested_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX dead_letter_command_requested_idx ON dead_letter_command (requested_at DESC);

CREATE TABLE dead_letter_command_step (
  command_id  UUID NOT NULL REFERENCES dead_letter_command (command_id),
  step        TEXT NOT NULL CHECK (step IN ('started', 'applied', 'no_effect', 'already_applied', 'refused', 'unknown', 'removed')),
  recorded_by TEXT NOT NULL CHECK (recorded_by <> ''),
  recorded_at TIMESTAMPTZ NOT NULL,
  -- A command starts once.
  PRIMARY KEY (command_id, step)
);
-- And it has one end.
CREATE UNIQUE INDEX dead_letter_command_end_uq ON dead_letter_command_step (command_id)
  WHERE step IN ('applied', 'no_effect', 'already_applied', 'refused', 'unknown');

CREATE TRIGGER dead_letter_command_append_only
  BEFORE UPDATE OR DELETE ON dead_letter_command
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER dead_letter_command_step_append_only
  BEFORE UPDATE OR DELETE ON dead_letter_command_step
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
