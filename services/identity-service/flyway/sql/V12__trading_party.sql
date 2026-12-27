-- Canonical trading-party identity (Decision D-172). Forward-only, additive.
--
-- One verified person or legal entity, of any nationality, is one trading party. Its id is
-- generated here and equals no account, organization or document number. Official documents and
-- registrations are evidence that points to a party; a party may have many, and a new one never
-- changes the party. Nothing here changes, merges or maps an existing row: approved cases stay
-- without a trading party until the owner approves the reconciliation.

CREATE TABLE trading_party (
  trading_party_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  party_type TEXT NOT NULL CHECK (party_type IN ('natural_person', 'legal_entity')),
  established_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT trading_party_type_uq UNIQUE (trading_party_id, party_type)
);

-- Which foreign evidence is accepted, per kind, country, jurisdiction and authority. A new country
-- or register is a new policy version, not new code. No version is created here, so no foreign
-- evidence is accepted. Accepting a document says nothing about eligibility to trade.
CREATE TABLE identity_policy_version (
  policy_version INT PRIMARY KEY CHECK (policy_version > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'retired')),
  prepared_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by TEXT NULL,
  approval_reference TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  CONSTRAINT identity_policy_approval_check CHECK (
    (status = 'draft' AND approved_by IS NULL AND approval_reference IS NULL AND approved_at IS NULL)
    OR (status <> 'draft' AND approved_by IS NOT NULL AND approved_by <> prepared_by
      AND approval_reference IS NOT NULL AND approved_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX identity_policy_one_approved_uq ON identity_policy_version (status) WHERE status = 'approved';

-- '' means "does not apply", so that unique and foreign keys cover those rows too.
CREATE TABLE identity_evidence_rule (
  identity_evidence_rule_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_version INT NOT NULL REFERENCES identity_policy_version(policy_version),
  party_type TEXT NOT NULL CHECK (party_type IN ('natural_person', 'legal_entity')),
  identifier_scheme TEXT NOT NULL,
  issuing_country TEXT NOT NULL DEFAULT '',
  jurisdiction TEXT NOT NULL DEFAULT '',
  issuing_authority TEXT NOT NULL DEFAULT '',
  -- Regular expression of the whole normalized value.
  value_pattern TEXT NOT NULL,
  -- FALSE: supporting evidence only, such as a tax number. It never opens a party by itself.
  can_establish_party BOOLEAN NOT NULL,
  CONSTRAINT identity_evidence_rule_uq
    UNIQUE (policy_version, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority),
  CONSTRAINT identity_evidence_rule_target_uq
    UNIQUE (identity_evidence_rule_id, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority)
);

CREATE FUNCTION identity_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'draft' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND (OLD.status, NEW.status) IN (('draft', 'approved'), ('approved', 'retired'))
    AND (NEW.policy_version, NEW.prepared_by, NEW.created_at) = (OLD.policy_version, OLD.prepared_by, OLD.created_at)
    AND (OLD.status = 'draft'
      OR (NEW.approved_by, NEW.approval_reference, NEW.approved_at) = (OLD.approved_by, OLD.approval_reference, OLD.approved_at))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'an identity policy version only moves from draft to approved to retired' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER identity_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON identity_policy_version
  FOR EACH ROW EXECUTE FUNCTION identity_policy_guard();

CREATE FUNCTION identity_evidence_rule_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM identity_policy_version WHERE policy_version = NEW.policy_version AND status = 'draft' FOR SHARE;
    IF FOUND THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'evidence rules are added to a draft policy version only' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER identity_evidence_rule_guard BEFORE INSERT OR UPDATE OR DELETE ON identity_evidence_rule
  FOR EACH ROW EXECUTE FUNCTION identity_evidence_rule_guard();

-- The document row must belong to the case that verified it.
ALTER TABLE verification_document ADD CONSTRAINT verification_document_case_uq UNIQUE (verification_document_id, verification_case_id);

-- Append-only history of the evidence verified for a party. An expired or replaced identifier
-- stays: it keeps pointing to the same party and can never open a second one.
CREATE TABLE trading_party_identifier (
  trading_party_identifier_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trading_party_id UUID NOT NULL,
  party_type TEXT NOT NULL,
  identifier_scheme TEXT NOT NULL,
  issuing_country TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT '',
  issuing_authority TEXT NOT NULL DEFAULT '',
  identifier_value TEXT NOT NULL,
  -- NULL only for the two Iranian national identifiers, whose rule is D-172 itself.
  identity_evidence_rule_id UUID NULL,
  valid_from DATE NULL,
  expires_on DATE NULL,
  replaces_identifier_id UUID NULL,
  verification_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  verification_document_id UUID NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (trading_party_id, party_type) REFERENCES trading_party (trading_party_id, party_type),
  CONSTRAINT trading_party_identifier_owner_uq UNIQUE (trading_party_identifier_id, trading_party_id),
  FOREIGN KEY (replaces_identifier_id, trading_party_id)
    REFERENCES trading_party_identifier (trading_party_identifier_id, trading_party_id),
  FOREIGN KEY (verification_document_id, verification_case_id)
    REFERENCES verification_document (verification_document_id, verification_case_id),
  FOREIGN KEY (identity_evidence_rule_id, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority)
    REFERENCES identity_evidence_rule (identity_evidence_rule_id, party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority),
  CONSTRAINT trading_party_identifier_uq
    UNIQUE (identifier_scheme, issuing_country, jurisdiction, issuing_authority, identifier_value),
  CONSTRAINT trading_party_identifier_validity_check CHECK (valid_from <= expires_on),
  -- ASCII only: look-alike letters of other scripts must not make a second identity.
  CONSTRAINT trading_party_identifier_value_check CHECK (identifier_value ~ '^[A-Z0-9]{1,64}$')
);

-- The same shape for a rule and for the evidence it accepts. The authority is required or
-- forbidden per kind, never optional: one document recorded with and without it would make two
-- identities. Iran's own passports, identity documents and company register are not evidence
-- here: the national identifier is. A LEI is issued worldwide and has no country.
CREATE FUNCTION identity_evidence_shape_ok(
  party_type TEXT, scheme TEXT, country TEXT, jurisdiction TEXT, authority TEXT
) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT scheme ~ '^[a-z][a-z0-9_]{1,63}$'
    AND (country ~ '^[A-Z]{2}$' OR (country = '' AND scheme = 'lei'))
    AND (jurisdiction = '' OR jurisdiction ~ ('^' || country || '(-[A-Z0-9]{1,16})?$'))
    AND (authority = '' OR authority ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$')
    AND CASE scheme
      WHEN 'ir_person_national_id' THEN party_type = 'natural_person' AND country = 'IR' AND jurisdiction = '' AND authority = ''
      WHEN 'ir_company_national_id' THEN party_type = 'legal_entity' AND country = 'IR' AND jurisdiction = '' AND authority = ''
      WHEN 'passport' THEN party_type = 'natural_person' AND country <> 'IR' AND jurisdiction = '' AND authority = ''
      WHEN 'national_identity_document' THEN party_type = 'natural_person' AND country <> 'IR' AND authority <> ''
      WHEN 'residence_identifier' THEN party_type = 'natural_person' AND authority <> ''
      WHEN 'company_registration' THEN party_type = 'legal_entity' AND country <> 'IR' AND jurisdiction <> '' AND authority <> ''
      WHEN 'lei' THEN party_type = 'legal_entity' AND country = '' AND jurisdiction = '' AND authority = ''
      ELSE authority <> ''
    END
$$;
ALTER TABLE identity_evidence_rule ADD CONSTRAINT identity_evidence_rule_shape_check CHECK (
  identity_evidence_shape_ok(party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority)
  AND identifier_scheme NOT IN ('ir_person_national_id', 'ir_company_national_id'));
ALTER TABLE trading_party_identifier ADD CONSTRAINT trading_party_identifier_shape_check CHECK (
  identity_evidence_shape_ok(party_type, identifier_scheme, issuing_country, jurisdiction, issuing_authority)
  AND CASE identifier_scheme
    WHEN 'ir_person_national_id' THEN identity_evidence_rule_id IS NULL AND identifier_value ~ '^[0-9]{10}$'
    WHEN 'ir_company_national_id' THEN identity_evidence_rule_id IS NULL AND identifier_value ~ '^[0-9]{11}$'
    ELSE identity_evidence_rule_id IS NOT NULL
  END);

CREATE FUNCTION trading_party_identifier_follows_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM identity_evidence_rule r JOIN identity_policy_version v USING (policy_version)
    WHERE r.identity_evidence_rule_id = NEW.identity_evidence_rule_id AND v.status = 'approved'
      AND NEW.identifier_value ~ ('^(?:' || r.value_pattern || ')$')
    FOR SHARE OF v;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no approved identity policy accepts this evidence' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trading_party_identifier_policy BEFORE INSERT ON trading_party_identifier
  FOR EACH ROW WHEN (NEW.identity_evidence_rule_id IS NOT NULL) EXECUTE FUNCTION trading_party_identifier_follows_policy();
CREATE INDEX trading_party_identifier_party_idx ON trading_party_identifier (trading_party_id);

-- For a person the link is on the account, whatever the nationality. An account that operates a
-- company is not linked: the company's own record is.
ALTER TABLE user_account ADD COLUMN trading_party_id UUID NULL REFERENCES trading_party(trading_party_id);
ALTER TABLE organization ADD COLUMN trading_party_id UUID NULL REFERENCES trading_party(trading_party_id);

-- Stability: a party and its evidence never change and are never removed, and a linked record keeps
-- its party and the Iranian identifier that proved it.
CREATE FUNCTION trading_party_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER trading_party_immutable BEFORE UPDATE OR DELETE ON trading_party
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();
CREATE TRIGGER trading_party_identifier_immutable BEFORE UPDATE OR DELETE ON trading_party_identifier
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();

CREATE FUNCTION trading_party_link_is_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the verified identity of a trading party cannot change' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER user_account_trading_party_permanent BEFORE UPDATE ON user_account
  FOR EACH ROW WHEN (OLD.trading_party_id IS NOT NULL AND NEW.trading_party_id IS DISTINCT FROM OLD.trading_party_id)
  EXECUTE FUNCTION trading_party_link_is_permanent();
CREATE TRIGGER organization_trading_party_permanent BEFORE UPDATE ON organization
  FOR EACH ROW WHEN (OLD.trading_party_id IS NOT NULL AND (
    NEW.trading_party_id IS DISTINCT FROM OLD.trading_party_id
    OR NEW.company_national_id IS DISTINCT FROM OLD.company_national_id
    OR NEW.country_of_incorporation IS DISTINCT FROM OLD.country_of_incorporation))
  EXECUTE FUNCTION trading_party_link_is_permanent();

CREATE FUNCTION iranian_identity_of_party_is_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM user_account WHERE user_account_id = OLD.user_account_id AND trading_party_id IS NOT NULL) THEN
    RAISE EXCEPTION 'the verified identity of a trading party cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER iranian_identity_trading_party_permanent BEFORE UPDATE ON iranian_national_identity
  FOR EACH ROW WHEN (NEW.national_id_number IS DISTINCT FROM OLD.national_id_number
    OR NEW.user_account_id IS DISTINCT FROM OLD.user_account_id)
  EXECUTE FUNCTION iranian_identity_of_party_is_permanent();
