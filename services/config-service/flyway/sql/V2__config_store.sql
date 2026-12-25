-- PG-config: the authoritative runtime store of published configuration
-- (Decisions D-057, D-103, D-104, D-116, D-153; data-models.md §6).
-- A published version is a complete snapshot and is never edited or deleted.

CREATE TABLE published_config_version (
  config_version_id            UUID PRIMARY KEY,
  version_no                   BIGINT NOT NULL UNIQUE CHECK (version_no >= 1),
  published_at                 TIMESTAMPTZ NOT NULL,
  published_by_admin_actor_id  TEXT NOT NULL CHECK (length(btrim(published_by_admin_actor_id)) > 0),
  source_draft_ids             JSONB NULL,
  is_current                   BOOLEAN NOT NULL DEFAULT FALSE,
  -- D-153: the caller's publication request. A repeated request returns the version it created.
  publication_id               UUID NOT NULL UNIQUE,
  -- D-153: authors and approvers of the drafts, as stated by the Admin backend, kept as evidence.
  approval_evidence            JSONB NOT NULL,
  changed_keys                 JSONB NOT NULL
);
CREATE UNIQUE INDEX published_config_version_current_idx ON published_config_version (is_current) WHERE is_current;
CREATE INDEX published_config_version_published_idx ON published_config_version (published_at DESC);

CREATE TABLE published_config_entry (
  config_entry_id   UUID PRIMARY KEY,
  config_version_id UUID NOT NULL REFERENCES published_config_version (config_version_id),
  setting_key       TEXT NOT NULL,
  value             JSONB NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL,
  UNIQUE (config_version_id, setting_key)
);
CREATE INDEX published_config_entry_key_idx ON published_config_entry (setting_key);

CREATE FUNCTION published_config_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'published configuration versions are never deleted' USING ERRCODE = 'P0001';
  END IF;
  -- Only the "current" marker moves, and only away from an older version.
  IF NEW.config_version_id IS DISTINCT FROM OLD.config_version_id
     OR NEW.version_no IS DISTINCT FROM OLD.version_no
     OR NEW.published_at IS DISTINCT FROM OLD.published_at
     OR NEW.published_by_admin_actor_id IS DISTINCT FROM OLD.published_by_admin_actor_id
     OR NEW.source_draft_ids IS DISTINCT FROM OLD.source_draft_ids
     OR NEW.publication_id IS DISTINCT FROM OLD.publication_id
     OR NEW.approval_evidence IS DISTINCT FROM OLD.approval_evidence
     OR NEW.changed_keys IS DISTINCT FROM OLD.changed_keys THEN
    RAISE EXCEPTION 'a published configuration version is immutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.is_current AND NOT OLD.is_current THEN
    RAISE EXCEPTION 'an older configuration version cannot become current again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER published_config_version_guard_trg
  BEFORE UPDATE OR DELETE ON published_config_version
  FOR EACH ROW EXECUTE FUNCTION published_config_version_guard();

CREATE FUNCTION published_config_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'published configuration entries are immutable' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER published_config_entry_guard_trg
  BEFORE UPDATE OR DELETE ON published_config_entry
  FOR EACH ROW EXECUTE FUNCTION published_config_entry_guard();

-- What each consumer last reported as applied (D-153). Operational status only: it is not
-- configuration and gives a consumer no authority.
CREATE TABLE consumer_sync_status (
  consumer_service          TEXT PRIMARY KEY,
  applied_config_version_id UUID NOT NULL REFERENCES published_config_version (config_version_id),
  applied_version_no        BIGINT NOT NULL,
  reported_at               TIMESTAMPTZ NOT NULL
);

-- Transactional outbox (data-models.md §0.2, §6.3).
CREATE TABLE outbox_message (
  outbox_id      UUID PRIMARY KEY,
  event_id       UUID NOT NULL UNIQUE,
  aggregate_id   UUID NOT NULL,
  event_type     TEXT NOT NULL,
  schema_version INT NOT NULL,
  payload        JSONB NOT NULL,
  headers        JSONB NULL,
  status         TEXT NOT NULL CHECK (status IN ('pending', 'published', 'failed')),
  created_at     TIMESTAMPTZ NOT NULL,
  published_at   TIMESTAMPTZ NULL,
  attempt_count  INT NOT NULL DEFAULT 0,
  last_error     TEXT NULL
);
CREATE INDEX outbox_message_poll_idx ON outbox_message (status, created_at);
CREATE INDEX outbox_message_aggregate_idx ON outbox_message (aggregate_id);
