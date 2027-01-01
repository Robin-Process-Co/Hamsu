-- Terms and privacy texts of the test on Test/Stage, apart from the real ones (Decision D-362 item 3). Forward-only, additive.
-- No text is published here. These texts approve nothing and carry no real registration: they count only for accounts that
-- were registered with them, and an acceptance of one never counts for a real text. An earlier release does not know these
-- tables, so it neither shows nor asks for anything in them.

CREATE TABLE test_legal_text_version (
  LIKE legal_text_version INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES,
  -- Each text says first that it is a test, in both languages.
  CONSTRAINT test_legal_text_version_label_check CHECK (
    COALESCE(sections #>> '{fa,0,title}' LIKE '[آزمایشی]%' AND sections #>> '{en,0,title}' LIKE '[TEST]%', FALSE))
);

CREATE TABLE test_legal_text_acceptance (
  legal_text_acceptance_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  legal_text_version_id UUID NOT NULL REFERENCES test_legal_text_version (legal_text_version_id),
  language TEXT NOT NULL CHECK (language IN ('fa', 'en')),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_account_id, legal_text_version_id)
);

CREATE TRIGGER test_legal_text_version_permanent BEFORE UPDATE OR DELETE ON test_legal_text_version
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER test_legal_text_version_not_emptied BEFORE TRUNCATE ON test_legal_text_version
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER test_legal_text_acceptance_permanent BEFORE UPDATE OR DELETE ON test_legal_text_acceptance
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER test_legal_text_acceptance_not_emptied BEFORE TRUNCATE ON test_legal_text_acceptance
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();

-- Their drafts are written and published like the others.
ALTER TABLE legal_document_draft DROP CONSTRAINT legal_document_draft_kind_check;
ALTER TABLE legal_document_draft ADD CONSTRAINT legal_document_draft_kind_check
  CHECK (kind IN ('privacy', 'terms', 'identity_video', 'passport', 'company_documents', 'test_privacy', 'test_terms'));
