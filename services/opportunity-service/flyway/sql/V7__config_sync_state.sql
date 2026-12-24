-- Synchronization state of the local configuration read model (Decisions D-104, D-116, D-153).
-- One row. It records which published version this service has applied and when it last
-- compared itself with config-service. It is state, not configuration: values and their
-- versions still come only from config-service.
CREATE TABLE config_sync_state (
  singleton                 BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  applied_version_no        BIGINT NOT NULL DEFAULT 0 CHECK (applied_version_no >= 0),
  applied_config_version_id UUID NULL,
  last_synced_at            TIMESTAMPTZ NULL,
  last_attempt_at           TIMESTAMPTZ NULL,
  last_error                TEXT NULL
);
INSERT INTO config_sync_state (singleton) VALUES (TRUE);
