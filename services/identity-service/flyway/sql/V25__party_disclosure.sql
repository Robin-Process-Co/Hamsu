-- Every reading of a party's name and contact for its counterparty (D-324). Forward-only and additive.
--
-- The row says who asked, for which transaction and about whom. It holds no name and no number.

CREATE TABLE party_disclosure_access (
  access_id UUID PRIMARY KEY,
  trading_party_id UUID NOT NULL REFERENCES trading_party (trading_party_id),
  asking_party_id UUID NOT NULL,
  opportunity_id UUID NOT NULL,
  allocation_id UUID NOT NULL,
  caller TEXT NOT NULL,
  -- The account whose contact was given: the person, or the representative of a company at that moment.
  contact_account_id UUID NULL REFERENCES user_account (user_account_id),
  mobile_given BOOLEAN NOT NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT party_disclosure_contact_check CHECK (contact_account_id IS NOT NULL OR NOT mobile_given)
);
CREATE INDEX party_disclosure_access_party_idx ON party_disclosure_access (trading_party_id, read_at);

CREATE TRIGGER party_disclosure_access_permanent BEFORE UPDATE OR DELETE ON party_disclosure_access
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
CREATE TRIGGER party_disclosure_access_not_emptied BEFORE TRUNCATE ON party_disclosure_access
  FOR EACH STATEMENT EXECUTE FUNCTION undertaking_record_is_permanent();
