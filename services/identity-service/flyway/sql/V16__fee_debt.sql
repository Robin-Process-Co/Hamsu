-- Read model of the platform-fee debts that competition-service records (Decision D-289). Forward-only and additive.
-- Identity owns no debt: it keeps what it was told, to answer whether a party has an overdue one. No amount
-- and no name is stored. Whether a debt is overdue is computed at each decision, never stored.

CREATE TABLE fee_debt (
  debt_id UUID PRIMARY KEY,
  -- As recorded by the publisher. A party joined to another one later is resolved when reading.
  party_id UUID NOT NULL REFERENCES trading_party (trading_party_id),
  -- Unknown when the first thing heard of a debt is that it closed.
  side TEXT NULL CHECK (side IN ('organizer', 'participant')),
  -- Rises with every change of the debt; an equal or lower one changes nothing.
  revision BIGINT NOT NULL CHECK (revision > 0),
  due_at TIMESTAMPTZ NULL,
  restriction_paused BOOLEAN NOT NULL,
  closed_as TEXT NULL CHECK (closed_as IN ('settled', 'cancelled')),
  closed_at TIMESTAMPTZ NULL,
  -- When the publisher made this revision.
  occurred_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fee_debt_closed_check CHECK ((closed_as IS NULL) = (closed_at IS NULL)),
  CONSTRAINT fee_debt_open_check CHECK (closed_as IS NOT NULL OR (side IS NOT NULL AND (restriction_paused OR due_at IS NOT NULL)))
);
CREATE INDEX fee_debt_open_party_idx ON fee_debt (party_id) WHERE closed_as IS NULL;

-- One row: when the model was last compared with a complete snapshot of the publisher. Until the
-- first comparison, and when the last one is too old, the state of every debt counts as unknown.
CREATE TABLE fee_debt_sync (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  compared_at TIMESTAMPTZ NULL,
  last_attempt_at TIMESTAMPTZ NULL,
  last_error TEXT NULL
);
INSERT INTO fee_debt_sync DEFAULT VALUES;
