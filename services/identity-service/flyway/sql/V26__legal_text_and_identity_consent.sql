-- Published legal texts and the consent before identity material is sent (Decisions D-339 and D-340). Forward-only, additive.
-- No text is published here. Until one is, nobody registers and no identity file or video is taken. terms_acceptance keeps
-- its rows as they are; they name versions without a text, count for nothing here and are not converted.
--
-- A published version never changes. An acceptance is evidence and is never changed or removed.

CREATE TABLE legal_text_version (
  legal_text_version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('privacy', 'terms')),
  version_number INT NOT NULL CHECK (version_number > 0),
  -- {"fa": [{"title": "…", "paragraphs": ["…"]}], "en": […]}
  sections JSONB NOT NULL CHECK (
    COALESCE(jsonb_typeof(sections -> 'fa') = 'array' AND jsonb_typeof(sections -> 'en') = 'array', FALSE)
    AND NOT jsonb_path_exists(sections, '$.*[*] ? (!(@.title.type() == "string" && @.paragraphs.type() == "array"))')
    AND NOT jsonb_path_exists(sections, '$.*[*].paragraphs[*] ? (@.type() != "string")')
    AND jsonb_path_exists(sections, '$.fa[*].paragraphs[*]') AND jsonb_path_exists(sections, '$.en[*].paragraphs[*]')),
  -- The first day, in Tehran.
  valid_from DATE NOT NULL,
  -- Whoever accepted an earlier version is asked again. A correction of wording says FALSE.
  requires_acceptance BOOLEAN NOT NULL,
  published_by TEXT NOT NULL,
  approval_reference TEXT NOT NULL CHECK (btrim(approval_reference) <> ''),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, version_number),
  UNIQUE (legal_text_version_id, kind)
);

-- One row for each document that an account accepted.
CREATE TABLE legal_text_acceptance (
  legal_text_acceptance_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  legal_text_version_id UUID NOT NULL REFERENCES legal_text_version (legal_text_version_id),
  language TEXT NOT NULL CHECK (language IN ('fa', 'en')),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_account_id, legal_text_version_id)
);

CREATE TABLE identity_consent_version (
  identity_consent_version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('identity_video', 'passport', 'company_documents')),
  version_number INT NOT NULL CHECK (version_number > 0),
  text_fa TEXT NOT NULL CHECK (btrim(text_fa) <> ''),
  text_en TEXT NOT NULL CHECK (btrim(text_en) <> ''),
  checkbox_fa TEXT NOT NULL CHECK (btrim(checkbox_fa) <> ''),
  checkbox_en TEXT NOT NULL CHECK (btrim(checkbox_en) <> ''),
  -- What an acceptance refers to: the text, an empty line and the words beside the box.
  shown_fa_sha256 TEXT NOT NULL GENERATED ALWAYS AS
    (encode(sha256(decode(replace(text_fa || E'\n\n' || checkbox_fa, '\', '\\'), 'escape')), 'hex')) STORED,
  shown_en_sha256 TEXT NOT NULL GENERATED ALWAYS AS
    (encode(sha256(decode(replace(text_en || E'\n\n' || checkbox_en, '\', '\\'), 'escape')), 'hex')) STORED,
  -- The privacy policy that the text sends the person to.
  privacy_version_id UUID NOT NULL,
  privacy_kind TEXT NOT NULL DEFAULT 'privacy' CHECK (privacy_kind = 'privacy'),
  effective_at TIMESTAMPTZ NOT NULL,
  published_by TEXT NOT NULL,
  approval_reference TEXT NOT NULL CHECK (btrim(approval_reference) <> ''),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, version_number),
  UNIQUE (identity_consent_version_id, privacy_version_id),
  FOREIGN KEY (privacy_version_id, privacy_kind) REFERENCES legal_text_version (legal_text_version_id, kind)
);

CREATE TABLE identity_consent_acceptance (
  identity_consent_acceptance_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  identity_consent_version_id UUID NOT NULL,
  privacy_version_id UUID NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('fa', 'en')),
  shown_sha256 TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_account_id, identity_consent_version_id),
  FOREIGN KEY (identity_consent_version_id, privacy_version_id)
    REFERENCES identity_consent_version (identity_consent_version_id, privacy_version_id)
);

CREATE TRIGGER legal_text_version_permanent BEFORE UPDATE OR DELETE ON legal_text_version
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER legal_text_acceptance_permanent BEFORE UPDATE OR DELETE ON legal_text_acceptance
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER identity_consent_version_permanent BEFORE UPDATE OR DELETE ON identity_consent_version
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER identity_consent_acceptance_permanent BEFORE UPDATE OR DELETE ON identity_consent_acceptance
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER legal_text_version_not_emptied BEFORE TRUNCATE ON legal_text_version
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER legal_text_acceptance_not_emptied BEFORE TRUNCATE ON legal_text_acceptance
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER identity_consent_version_not_emptied BEFORE TRUNCATE ON identity_consent_version
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER identity_consent_acceptance_not_emptied BEFORE TRUNCATE ON identity_consent_acceptance
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
