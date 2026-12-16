-- Decision/status-change audit for verification cases (admin-panel.md §3; D-076).
-- Never store personal document bytes, object payloads, or biometrics in this table.

CREATE TABLE IF NOT EXISTS verification_decision_audit (
  verification_decision_audit_id UUID PRIMARY KEY,
  verification_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  action TEXT NOT NULL CHECK (action IN (
    'approve', 'reject', 'request_missing_info', 'status_change'
  )),
  outcome TEXT NULL,
  reason TEXT NOT NULL,
  decided_by_actor_id TEXT NOT NULL,
  permission_key_used TEXT NOT NULL,
  case_kind TEXT NOT NULL,
  previous_status TEXT NULL,
  new_status TEXT NULL,
  decided_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_decision_audit_case_idx
  ON verification_decision_audit (verification_case_id, decided_at DESC);

CREATE INDEX IF NOT EXISTS verification_decision_audit_actor_idx
  ON verification_decision_audit (decided_by_actor_id, decided_at DESC);
