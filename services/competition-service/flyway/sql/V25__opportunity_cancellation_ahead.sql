-- A cancellation that arrived before its publication (determination TD-006).
--
-- opportunity-service cancels only what it has published, so a cancellation of a competition this
-- service does not know means that the publication has not been applied here yet. Until now such
-- an event was refused and ended in the dead-letter queue, and a publication applied later opened
-- a competition for a cancelled opportunity. The cancellation is now kept here, and the
-- publication that arrives later creates the competition as cancelled.
--
-- One row per opportunity: a cancellation is final, so a second one adds nothing.
-- `applied_at` is set when the publication arrived and the competition was created as cancelled.
CREATE TABLE opportunity_cancellation_ahead (
  opportunity_id  UUID PRIMARY KEY,
  source_event_id UUID NOT NULL,
  event_time      TIMESTAMPTZ NOT NULL,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  applied_at      TIMESTAMPTZ NULL
);
