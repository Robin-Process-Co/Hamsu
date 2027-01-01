-- Documented platform and SMS disruptions (D-325, D-356) and the outbox of the event a confirmed one
-- publishes. A confirmed record never changes. Forward-only, additive.
CREATE TABLE confirmation_disruption (
  disruption_id UUID PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('platform', 'sms')),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL CHECK (ended_at > started_at),
  evidence TEXT NOT NULL,
  reason TEXT NOT NULL,
  client_key UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'validated', 'rejected')),
  reported_by UUID NOT NULL,
  reported_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  decided_by UUID NULL,
  decided_at TIMESTAMPTZ NULL,
  decision_reason TEXT NULL,
  UNIQUE (reported_by, client_key),
  CHECK ((status = 'reported') = (decided_by IS NULL))
);

CREATE FUNCTION confirmation_disruption_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'reported' THEN
    RAISE EXCEPTION 'a decided disruption record does not change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER confirmation_disruption_final BEFORE UPDATE OR DELETE ON confirmation_disruption
  FOR EACH ROW EXECUTE FUNCTION confirmation_disruption_final();

CREATE TABLE outbox_message (
  outbox_id UUID PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  schema_version INT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published')),
  attempt_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  published_at TIMESTAMPTZ NULL
);
CREATE INDEX outbox_message_pending_idx ON outbox_message (created_at) WHERE status = 'pending';
