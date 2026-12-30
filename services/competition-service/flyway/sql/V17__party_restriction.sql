-- Copy of the identity restrictions of trading parties that identity-service announces
-- (`identity.party_restriction_changed` and its snapshot; Docs/proposals/trading-party-identity.md).
-- Forward-only and additive. Identity is the authority; this service keeps what it was told, to
-- pause, freeze and hold where Decisions D-229, D-237, D-238, D-242, D-251 and D-260 say so. No
-- name, no document and no date of a document is stored: a cause name and when it began.

CREATE TABLE party_restriction (
  -- The canonical trading party, as identity names it.
  party_id UUID PRIMARY KEY,
  -- Rises by one at every change of the causes; an equal or lower one changes nothing.
  revision BIGINT NOT NULL CHECK (revision > 0),
  -- The full state of that revision: [{ "cause": name, "since": UTC instant }], sorted by cause.
  -- Empty when the party is clear. A party without a row was never restricted.
  causes JSONB NOT NULL CHECK (jsonb_typeof(causes) = 'array'),
  -- When identity recorded this revision.
  occurred_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX party_restriction_restricted_idx ON party_restriction (party_id) WHERE causes <> '[]'::jsonb;

-- One row: when the copy was last compared with a complete snapshot of identity. Until the first
-- comparison, and when the last one is too old, the state of every party counts as unknown.
CREATE TABLE party_restriction_sync (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  compared_at TIMESTAMPTZ NULL,
  last_attempt_at TIMESTAMPTZ NULL,
  last_error TEXT NULL
);
INSERT INTO party_restriction_sync DEFAULT VALUES;
