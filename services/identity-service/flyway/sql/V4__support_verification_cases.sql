-- Support / verification containers (data-models.md §2.5–§2.6D).
-- Exact Permission Catalog keys for email replace / incomplete deactivation remain OPEN (D-124).

CREATE TABLE IF NOT EXISTS support_ticket (
  support_ticket_id UUID PRIMARY KEY,
  user_account_id UUID NULL REFERENCES user_account(user_account_id),
  registration_request_id UUID NULL REFERENCES registration_request(registration_request_id),
  ticket_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'under_review', 'resolved', 'rejected')),
  requester_evidence_refs JSONB NULL,
  summary TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS support_ticket_status_idx
  ON support_ticket (status, updated_at);
CREATE INDEX IF NOT EXISTS support_ticket_user_idx
  ON support_ticket (user_account_id);

CREATE TABLE IF NOT EXISTS support_decision (
  support_decision_id UUID PRIMARY KEY,
  support_ticket_id UUID NOT NULL REFERENCES support_ticket(support_ticket_id),
  decision_type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  decided_by_actor_id TEXT NOT NULL,
  permission_key_used TEXT NOT NULL,
  reason TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL,
  audit_correlation_id UUID NULL
);

CREATE TABLE IF NOT EXISTS verification_case (
  verification_case_id UUID PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('natural_person', 'legal_entity', 'representative_authority')),
  party_id UUID NOT NULL,
  user_account_id UUID NULL REFERENCES user_account(user_account_id),
  case_kind TEXT NOT NULL,
  provider TEXT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'not_started', 'in_progress', 'under_review', 'correction_required',
    'approved', 'rejected', 'technical_failure'
  )),
  checklist_codes JSONB NULL,
  support_ticket_id UUID NULL REFERENCES support_ticket(support_ticket_id),
  decided_by_actor_id TEXT NULL,
  decision_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_case_user_kind_idx
  ON verification_case (user_account_id, case_kind);
CREATE INDEX IF NOT EXISTS verification_case_status_idx
  ON verification_case (status, updated_at);

CREATE TABLE IF NOT EXISTS incomplete_registration_deactivation (
  deactivation_id UUID PRIMARY KEY,
  user_account_id UUID NOT NULL REFERENCES user_account(user_account_id),
  support_ticket_id UUID NOT NULL REFERENCES support_ticket(support_ticket_id),
  eligibility_snapshot JSONB NOT NULL,
  identifier_conflict_check JSONB NOT NULL,
  decided_by_actor_id TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL
);
