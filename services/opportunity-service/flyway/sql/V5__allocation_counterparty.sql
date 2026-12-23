-- Decision D-151: during the competition the producer and the exact delivery location are
-- organizer- and Admin-only (D-147). After an allocation is finalized, the participant who holds
-- it needs them to take delivery. opportunity-service never reads PG-competition (D-061): the
-- fact arrives as `allocation.finalized` and is kept here. A row is never updated or removed.
CREATE TABLE opportunity_counterparty (
  opportunity_id UUID NOT NULL REFERENCES opportunity (opportunity_id),
  party_id       UUID NOT NULL,
  allocation_id  UUID NOT NULL,
  finalized_at   TIMESTAMPTZ NOT NULL,
  source_event_id UUID NOT NULL,
  recorded_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (opportunity_id, party_id, allocation_id)
);
