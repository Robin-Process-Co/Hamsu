-- Support calendar and response targets (owner decisions of 2026-12-25). A published
-- version never changes: each ticket keeps the version and the instants it was given.
CREATE TABLE support_policy_version (
  version INT PRIMARY KEY CHECK (version > 0),
  document JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'retired')),
  authored_by UUID NOT NULL,
  published_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  published_at TIMESTAMPTZ NULL,
  CHECK (published_by IS NULL OR published_by <> authored_by),
  CHECK ((published_at IS NULL) = (published_by IS NULL)),
  CHECK (status <> 'active' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX support_policy_one_active ON support_policy_version ((true)) WHERE status = 'active';
CREATE UNIQUE INDEX support_policy_one_draft ON support_policy_version ((true)) WHERE status = 'draft';

CREATE FUNCTION support_policy_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.document IS DISTINCT FROM OLD.document
     OR NEW.authored_by IS DISTINCT FROM OLD.authored_by OR NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'support policy versions are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER support_policy_immutable BEFORE UPDATE OR DELETE ON support_policy_version
  FOR EACH ROW EXECUTE FUNCTION support_policy_immutable();

ALTER TABLE customer_ticket
  ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('critical', 'high', 'normal', 'low')),
  ADD COLUMN category TEXT NULL,
  ADD COLUMN sla_policy_version INT NULL REFERENCES support_policy_version (version),
  ADD COLUMN first_response_due_at TIMESTAMPTZ NULL,
  ADD COLUMN first_response_at_risk_at TIMESTAMPTZ NULL,
  ADD COLUMN first_responded_at TIMESTAMPTZ NULL,
  ADD COLUMN resolution_due_at TIMESTAMPTZ NULL,
  ADD COLUMN resolution_at_risk_at TIMESTAMPTZ NULL;

ALTER TABLE customer_ticket_history DROP CONSTRAINT customer_ticket_history_action_check;
ALTER TABLE customer_ticket_history ADD CONSTRAINT customer_ticket_history_action_check
  CHECK (action IN ('assign', 'status', 'reopen', 'access_grant', 'access_revoke', 'classify'));
