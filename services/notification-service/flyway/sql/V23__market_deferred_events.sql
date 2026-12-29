-- Marketplace events whose recipients could not be read. They leave the queue, so that one of them
-- never holds the others, and are applied again from here. The envelope carries ids only.
CREATE TABLE market_deferred_event (
  event_id UUID PRIMARY KEY,
  event_type TEXT NOT NULL,
  envelope JSONB NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  next_attempt_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX market_deferred_event_due_idx ON market_deferred_event (next_attempt_at);
