-- Canonical trading-party identity (Decision D-172). Forward-only, additive.
--
-- One verified Iranian company or person maps to one trading party. The row is written only when
-- a reviewer approves the verification case that proves the national identifier. Its id keeps the
-- values of D-114 / D-115: the organization or the account that was verified first.
-- Nothing here changes, merges or maps an existing row. Existing approved cases stay unmapped,
-- and therefore without a trading party, until the owner approves the reconciliation.
-- Foreign parties have no identifier rule yet, so no scheme exists for them.

CREATE TABLE trading_party (
  trading_party_id UUID PRIMARY KEY,
  party_type TEXT NOT NULL,
  identifier_scheme TEXT NOT NULL,
  identifier_value TEXT NOT NULL,
  verification_case_id UUID NOT NULL REFERENCES verification_case(verification_case_id),
  established_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT trading_party_identifier_uq UNIQUE (identifier_scheme, identifier_value),
  CONSTRAINT trading_party_identifier_check CHECK (
    (party_type = 'legal_entity' AND identifier_scheme = 'ir_company_national_id' AND identifier_value ~ '^[0-9]{11}$')
    OR (party_type = 'natural_person' AND identifier_scheme = 'ir_person_national_id' AND identifier_value ~ '^[0-9]{10}$')
  )
);

ALTER TABLE organization ADD COLUMN trading_party_id UUID NULL REFERENCES trading_party(trading_party_id);
ALTER TABLE iranian_national_identity ADD COLUMN trading_party_id UUID NULL REFERENCES trading_party(trading_party_id);

-- Stability: a trading party never changes and is never removed, and a record that belongs to one
-- keeps both the party and the identifier that proved it.
CREATE FUNCTION trading_party_is_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'trading_party rows are immutable' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER trading_party_immutable BEFORE UPDATE OR DELETE ON trading_party
  FOR EACH ROW EXECUTE FUNCTION trading_party_is_immutable();

CREATE FUNCTION trading_party_link_is_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the verified identity of a trading party cannot change' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER organization_trading_party_permanent BEFORE UPDATE ON organization
  FOR EACH ROW WHEN (OLD.trading_party_id IS NOT NULL AND (
    NEW.trading_party_id IS DISTINCT FROM OLD.trading_party_id
    OR NEW.company_national_id IS DISTINCT FROM OLD.company_national_id
    OR NEW.country_of_incorporation IS DISTINCT FROM OLD.country_of_incorporation))
  EXECUTE FUNCTION trading_party_link_is_permanent();
CREATE TRIGGER iranian_identity_trading_party_permanent BEFORE UPDATE ON iranian_national_identity
  FOR EACH ROW WHEN (OLD.trading_party_id IS NOT NULL AND (
    NEW.trading_party_id IS DISTINCT FROM OLD.trading_party_id
    OR NEW.national_id_number IS DISTINCT FROM OLD.national_id_number))
  EXECUTE FUNCTION trading_party_link_is_permanent();
