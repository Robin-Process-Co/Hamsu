-- Reservations and opportunities that need no further answer. A selection or reserve invitation
-- applied after one of them closed is not shown. Ids only.
CREATE TABLE market_closed_subject (
  subject_id UUID PRIMARY KEY,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
