-- Decision D-161: operator identity comes from the operator's own token.

-- Sensitive commands accept an operator token once. The token id is recorded in the
-- transaction of the command; a second use finds the row. Rows are removed after expiry.
CREATE TABLE operator_token_use (
  token_id    TEXT PRIMARY KEY CHECK (length(token_id) BETWEEN 1 AND 200),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operator_token_use_expiry_idx ON operator_token_use (expires_at);

-- How the publisher was authenticated: command client, operator subject, identity-provider
-- session, permission and correlation id. Never a token. Null only for versions published
-- before this contract.
ALTER TABLE published_config_version ADD COLUMN publication_auth JSONB NULL;

CREATE OR REPLACE FUNCTION published_config_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
     OR NEW.changed_keys IS DISTINCT FROM OLD.changed_keys
     OR NEW.publication_auth IS DISTINCT FROM OLD.publication_auth THEN
    RAISE EXCEPTION 'a published configuration version is immutable' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.is_current AND NOT OLD.is_current THEN
    RAISE EXCEPTION 'an older configuration version cannot become current again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
