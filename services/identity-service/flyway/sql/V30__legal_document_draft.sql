-- Drafts of the legal texts and consent texts, and their approval by a second person (Decisions D-347 and D-352). Forward-only, additive.
-- No text is published here. A draft is seen by operators only; what is published is copied to legal_text_version or
-- identity_consent_version (V26) and never changes there.

CREATE TABLE legal_document_draft (
  draft_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('privacy', 'terms', 'identity_video', 'passport', 'company_documents')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'returned', 'published')),
  revision INT NOT NULL CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One open draft of each document at a time.
CREATE UNIQUE INDEX legal_document_draft_open_uq ON legal_document_draft (kind) WHERE status <> 'published';

-- Every saved state of a draft, with its author. Never changed or removed.
CREATE TABLE legal_document_revision (
  draft_id UUID NOT NULL REFERENCES legal_document_draft (draft_id),
  revision INT NOT NULL CHECK (revision > 0),
  content JSONB NOT NULL,
  -- The first day in Tehran. NULL while it is not decided.
  valid_from DATE,
  requires_acceptance BOOLEAN NOT NULL,
  change_note TEXT NOT NULL CHECK (btrim(change_note) <> ''),
  written_by TEXT NOT NULL CHECK (btrim(written_by) <> ''),
  written_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (draft_id, revision)
);

CREATE TABLE legal_document_event (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id UUID NOT NULL,
  revision INT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('submitted', 'returned', 'published')),
  operator_id TEXT NOT NULL CHECK (btrim(operator_id) <> ''),
  -- Why it was returned.
  reason TEXT,
  -- Where the owner's approval and the legal review are kept, and the number under which it was published.
  approval_reference TEXT,
  legal_review_reference TEXT,
  version_number INT,
  -- Published by the Super Admin alone, who wrote or submitted it (D-352).
  sole_approval BOOLEAN NOT NULL DEFAULT FALSE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (draft_id, revision) REFERENCES legal_document_revision (draft_id, revision),
  CONSTRAINT legal_document_event_shape_check CHECK (
    (action = 'returned') = (reason IS NOT NULL AND btrim(reason) <> '')
    AND (action = 'published') = (approval_reference IS NOT NULL AND btrim(approval_reference) <> '')
    AND (action = 'published') = (legal_review_reference IS NOT NULL AND btrim(legal_review_reference) <> '')
    AND (action = 'published') = (version_number IS NOT NULL)
    AND (action = 'published' OR NOT sole_approval))
);
CREATE UNIQUE INDEX legal_document_event_published_uq ON legal_document_event (draft_id) WHERE action = 'published';

-- Nobody publishes a text that they wrote a part of or submitted, except the Super Admin while one person is enough.
CREATE FUNCTION legal_document_second_person() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action <> 'published' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM legal_document_event WHERE draft_id = NEW.draft_id AND revision = NEW.revision AND action = 'submitted') THEN
    RAISE EXCEPTION 'a legal document is published after it was submitted';
  END IF;
  IF NEW.sole_approval AND COALESCE((SELECT approvers FROM approval_mode_change WHERE process = 'legal_text'
      ORDER BY approval_mode_change_id DESC LIMIT 1), 1) = 1 THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM legal_document_revision WHERE draft_id = NEW.draft_id AND written_by = NEW.operator_id)
    OR EXISTS (SELECT 1 FROM legal_document_event WHERE draft_id = NEW.draft_id AND action = 'submitted' AND operator_id = NEW.operator_id) THEN
    RAISE EXCEPTION 'a legal document is published by a second person';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER legal_document_event_second_person BEFORE INSERT ON legal_document_event
  FOR EACH ROW EXECUTE FUNCTION legal_document_second_person();

CREATE TRIGGER legal_document_revision_permanent BEFORE UPDATE OR DELETE ON legal_document_revision
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER legal_document_event_permanent BEFORE UPDATE OR DELETE ON legal_document_event
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER legal_document_revision_not_emptied BEFORE TRUNCATE ON legal_document_revision
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER legal_document_event_not_emptied BEFORE TRUNCATE ON legal_document_event
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
