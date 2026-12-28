-- Standing platform-fee undertaking (Decisions D-198 and D-282, TD-009). Forward-only and additive.
-- No version is created here, so nobody can accept anything yet, and terms_acceptance is not converted.
--
-- A published version never changes. An acceptance is a request, bound to one single-use code, and one
-- evidence row that repeats what the request fixed. Neither is ever changed or removed.

CREATE TABLE undertaking_version (
  undertaking_version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind = 'platform_fee'),
  version_number INT NOT NULL CHECK (version_number > 0),
  text_fa TEXT NOT NULL CHECK (btrim(text_fa) <> ''),
  text_en TEXT NOT NULL CHECK (btrim(text_en) <> ''),
  -- What an acceptance refers to; computed here so that it cannot differ from the text.
  text_fa_sha256 TEXT NOT NULL GENERATED ALWAYS AS (encode(sha256(decode(replace(text_fa, '\', '\\'), 'escape')), 'hex')) STORED,
  text_en_sha256 TEXT NOT NULL GENERATED ALWAYS AS (encode(sha256(decode(replace(text_en, '\', '\\'), 'escape')), 'hex')) STORED,
  effective_at TIMESTAMPTZ NOT NULL,
  published_by TEXT NOT NULL,
  approval_reference TEXT NOT NULL CHECK (btrim(approval_reference) <> ''),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, version_number)
);

CREATE TABLE undertaking_acceptance_request (
  undertaking_acceptance_request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  undertaking_version_id UUID NOT NULL REFERENCES undertaking_version (undertaking_version_id),
  -- The party that is bound: for a company the company, not its representative (TD-041).
  trading_party_id UUID NOT NULL REFERENCES trading_party (trading_party_id),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  -- The authority the account acted under; NULL for a person who acts for themselves.
  representative_authority_id UUID NULL REFERENCES representative_authority (representative_authority_id),
  language TEXT NOT NULL CHECK (language IN ('fa', 'en')),
  text_sha256 TEXT NOT NULL,
  -- The number the code went to. The contact row may change later, the evidence may not.
  mobile_e164 TEXT NOT NULL,
  challenge_id UUID NOT NULL UNIQUE REFERENCES auth_challenge (challenge_id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (undertaking_acceptance_request_id, undertaking_version_id, trading_party_id)
);

CREATE TABLE undertaking_acceptance (
  undertaking_acceptance_request_id UUID PRIMARY KEY,
  undertaking_version_id UUID NOT NULL,
  trading_party_id UUID NOT NULL,
  -- The code was verified and this row written in one transaction.
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trading_party_id, undertaking_version_id),
  FOREIGN KEY (undertaking_acceptance_request_id, undertaking_version_id, trading_party_id)
    REFERENCES undertaking_acceptance_request (undertaking_acceptance_request_id, undertaking_version_id, trading_party_id)
);

CREATE FUNCTION undertaking_record_is_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are permanent', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER undertaking_version_permanent BEFORE UPDATE OR DELETE ON undertaking_version
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER undertaking_acceptance_request_permanent BEFORE UPDATE OR DELETE ON undertaking_acceptance_request
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER undertaking_acceptance_permanent BEFORE UPDATE OR DELETE ON undertaking_acceptance
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
