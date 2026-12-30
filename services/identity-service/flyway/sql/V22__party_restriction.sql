-- Identity restrictions of a trading party (Decisions D-221, D-222, D-229, D-239). Forward-only and additive.
--
-- Two causes only: the verified passport expired, or the verification was revoked. A fee debt is not one (V16).
-- Every change is a new row with the whole state; the highest revision of a party counts. The migration
-- restricts nobody.

CREATE TABLE party_restriction_revision (
  trading_party_id UUID NOT NULL REFERENCES trading_party (trading_party_id),
  revision INT NOT NULL CHECK (revision > 0),
  -- When each cause began; NULL while it does not hold. The other cause coming or going does not move it.
  passport_expired_since TIMESTAMPTZ NULL,
  verification_revoked_since TIMESTAMPTZ NULL,
  -- Milliseconds, as in the event and the snapshot.
  occurred_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (trading_party_id, revision),
  CONSTRAINT party_restriction_first_check
    CHECK (revision > 1 OR num_nonnulls(passport_expired_since, verification_revoked_since) > 0),
  CONSTRAINT party_restriction_since_check
    CHECK (passport_expired_since <= occurred_at AND verification_revoked_since <= occurred_at)
);

CREATE TRIGGER party_restriction_revision_permanent BEFORE UPDATE OR DELETE ON party_restriction_revision
  FOR EACH ROW EXECUTE FUNCTION undertaking_record_is_permanent();
