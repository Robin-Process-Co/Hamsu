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

-- Append-only history of the evidence verified for a party. '' means "does not apply", so that
-- the unique constraint also covers those rows. An expired or replaced identifier stays: it keeps
-- pointing to the same party and can never open a second one.
CREATE TABLE trading_party_identifier (
  trading_party_identifier_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trading_party_id UUID NOT NULL,
  party_type TEXT NOT NULL,
  identifier_scheme TEXT NOT NULL,
  issuing_country TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT '',
  issuing_authority TEXT NOT NULL DEFAULT '',
  identifier_value TEXT NOT NULL,
  expires_on DATE NULL,
  replaces_identifier_id UUID NULL,
  verification_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (trading_party_id, party_type) REFERENCES trading_party (trading_party_id, party_type),
  CONSTRAINT trading_party_identifier_owner_uq UNIQUE (trading_party_identifier_id, trading_party_id),
  FOREIGN KEY (replaces_identifier_id, trading_party_id)
    REFERENCES trading_party_identifier (trading_party_identifier_id, trading_party_id),
  CONSTRAINT trading_party_identifier_uq
    UNIQUE (identifier_scheme, issuing_country, jurisdiction, issuing_authority, identifier_value),
  -- ASCII only: look-alike letters of other scripts must not make a second identity.
  CONSTRAINT trading_party_identifier_format_check CHECK (
    issuing_country ~ '^[A-Z]{2}$'
    AND identifier_value ~ '^[A-Z0-9]{1,64}$'
    AND (jurisdiction = '' OR jurisdiction ~ ('^' || issuing_country || '(-[A-Z0-9]{1,16})?$'))
    AND (issuing_authority = '' OR issuing_authority ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$')
  ),
  -- The authority is required or forbidden per kind, never optional: one document recorded with and
  -- without it would make two identities.
  -- A further kind of evidence is added by a reviewed migration. Iran's own passports, identity
  -- documents and company register are not evidence here: the national identifier is.
  CONSTRAINT trading_party_identifier_scheme_check CHECK (
    (identifier_scheme = 'ir_person_national_id' AND party_type = 'natural_person' AND issuing_country = 'IR'
      AND jurisdiction = '' AND issuing_authority = '' AND identifier_value ~ '^[0-9]{10}$')
    OR (identifier_scheme = 'ir_company_national_id' AND party_type = 'legal_entity' AND issuing_country = 'IR'
      AND jurisdiction = '' AND issuing_authority = '' AND identifier_value ~ '^[0-9]{11}$')
    OR (identifier_scheme = 'passport' AND party_type = 'natural_person' AND issuing_country <> 'IR'
      AND jurisdiction = '' AND issuing_authority = '')
    OR (identifier_scheme = 'national_identity_document' AND party_type = 'natural_person' AND issuing_country <> 'IR'
      AND jurisdiction = '' AND issuing_authority <> '')
    OR (identifier_scheme = 'residence_identifier' AND party_type = 'natural_person'
      AND jurisdiction = '' AND issuing_authority <> '')
    OR (identifier_scheme = 'company_registration' AND party_type = 'legal_entity' AND issuing_country <> 'IR'
      AND jurisdiction <> '' AND issuing_authority <> '')
  )
);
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
