-- The decision history of verification cases is append-only (Docs/audit-log.md). Forward-only: no row is read or changed.

CREATE TRIGGER verification_decision_audit_permanent BEFORE UPDATE OR DELETE ON verification_decision_audit
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER verification_decision_audit_not_emptied BEFORE TRUNCATE ON verification_decision_audit
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
