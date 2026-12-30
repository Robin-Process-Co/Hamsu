-- Requests of a signed-in person about their own data (Decision D-350). Forward-only and additive.
-- A request is recorded and answered by a person. Nothing here discloses, changes, closes or deletes anything.
CREATE TABLE privacy_request (
  privacy_request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- What the person quotes when they ask about it.
  reference TEXT NOT NULL UNIQUE CHECK (reference ~ '^PR-[0-9A-F]{10}$'),
  user_account_id UUID NOT NULL REFERENCES user_account (user_account_id),
  request_type TEXT NOT NULL CHECK (request_type IN ('access', 'copy', 'correction', 'account_closure', 'deletion')),
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_review', 'answered', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX privacy_request_account_idx ON privacy_request (user_account_id, created_at DESC);
-- One open request of each type for an account.
CREATE UNIQUE INDEX privacy_request_open_uq ON privacy_request (user_account_id, request_type) WHERE status IN ('received', 'in_review');

CREATE TABLE privacy_request_event (
  privacy_request_event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  privacy_request_id UUID NOT NULL REFERENCES privacy_request (privacy_request_id),
  status TEXT NOT NULL CHECK (status IN ('in_review', 'answered', 'declined')),
  operator_id TEXT NOT NULL CHECK (btrim(operator_id) <> ''),
  -- What the person reads.
  answer TEXT,
  -- How the operator made sure that the person may have what they asked for. For operators only.
  authority_check TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (privacy_request_id, status),
  CONSTRAINT privacy_request_event_shape_check CHECK (
    (status = 'in_review') = (answer IS NULL) AND (answer IS NULL OR btrim(answer) <> '')
    AND (status = 'answered') = (authority_check IS NOT NULL AND btrim(authority_check) <> ''))
);
