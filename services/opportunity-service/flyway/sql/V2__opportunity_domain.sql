-- PG-opportunity domain schema. Source: Docs/data-models.md §0.2–§0.4, §3.1–§3.6 (Decision D-145).
-- Forward-only (D-084). V1 is left untouched.

CREATE TABLE opportunity (
  opportunity_id              UUID PRIMARY KEY,
  organizer_party_id          UUID NOT NULL,
  created_by_account_id       UUID NOT NULL,
  state                       TEXT NOT NULL CHECK (state IN (
    'Draft', 'Pending approval', 'Published', 'Active', 'Ended',
    'Allocating', 'Closed, allocated', 'Closed, no winner', 'Cancelled')),
  title                       TEXT NULL,
  competition_mode            TEXT NULL CHECK (competition_mode IN ('auction', 'tender')),
  divisible                   BOOLEAN NOT NULL DEFAULT FALSE,
  transaction_currency        TEXT NOT NULL,
  price_unit                  TEXT NULL,
  quantity_unit               TEXT NULL,
  qcap                        NUMERIC NOT NULL CHECK (qcap > 0),
  qmin                        NUMERIC NULL CHECK (qmin > 0),
  quantity_step               NUMERIC NULL CHECK (quantity_step > 0),
  base_price                  NUMERIC NULL CHECK (base_price > 0),
  price_step                  NUMERIC NULL CHECK (price_step > 0),
  max_price_step              NUMERIC NULL CHECK (max_price_step > 0),
  price_weight                NUMERIC NULL,
  quantity_weight             NUMERIC NULL,
  min_allocation_quantity     NUMERIC NULL CHECK (min_allocation_quantity > 0),
  min_total_allocation        NUMERIC NULL CHECK (min_total_allocation > 0),
  max_winner_count            INT NULL CHECK (max_winner_count >= 1),
  full_completion_required    BOOLEAN NOT NULL DEFAULT FALSE,
  automatic_extension_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  start_time                  TIMESTAMPTZ NULL,
  end_time                    TIMESTAMPTZ NULL,
  withdrawal_deadline         TIMESTAMPTZ NULL,
  rule_version                TEXT NULL,
  bound_config_version_id     UUID NULL,
  parameters_locked_at        TIMESTAMPTZ NULL,
  published_parameters        JSONB NULL,
  submitted_at                TIMESTAMPTZ NULL,
  published_at                TIMESTAMPTZ NULL,
  parent_opportunity_id       UUID NULL UNIQUE REFERENCES opportunity (opportunity_id),
  is_remainder                BOOLEAN NOT NULL DEFAULT FALSE,
  closure_reason              TEXT NULL,
  row_version                 BIGINT NOT NULL DEFAULT 1,
  created_at                  TIMESTAMPTZ NOT NULL,
  updated_at                  TIMESTAMPTZ NOT NULL,
  -- competition-rules.md §10.1: both weights positive, total 100.
  CONSTRAINT opportunity_weights_check CHECK (
    (price_weight IS NULL AND quantity_weight IS NULL)
    OR (price_weight > 0 AND quantity_weight > 0 AND price_weight + quantity_weight = 100)),
  CONSTRAINT opportunity_window_check CHECK (
    start_time IS NULL OR end_time IS NULL OR end_time > start_time),
  -- competition-rules.md §5.2: no tender maximum-decrement rule exists.
  CONSTRAINT opportunity_max_step_auction_only CHECK (
    max_price_step IS NULL OR competition_mode = 'auction'),
  CONSTRAINT opportunity_qmin_within_cap CHECK (qmin IS NULL OR qmin <= qcap),
  CONSTRAINT opportunity_min_total_within_cap CHECK (
    min_total_allocation IS NULL OR min_total_allocation <= qcap),
  CONSTRAINT opportunity_remainder_parent CHECK (
    is_remainder = (parent_opportunity_id IS NOT NULL)),
  -- D-009: a remainder never starts a further Automatic Extension.
  CONSTRAINT opportunity_remainder_no_chain CHECK (
    NOT (is_remainder AND automatic_extension_enabled))
);

CREATE INDEX opportunity_organizer_state_idx ON opportunity (organizer_party_id, state);
CREATE INDEX opportunity_state_start_idx ON opportunity (state, start_time);
CREATE INDEX opportunity_state_end_idx ON opportunity (state, end_time);
CREATE INDEX opportunity_published_listing_idx ON opportunity (published_at DESC, opportunity_id)
  WHERE published_at IS NOT NULL;

-- Lifecycle, lock and retention rules enforced in the database as well as in the service.
CREATE FUNCTION opportunity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'opportunity rows are never deleted' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- D-010: only a system-created remainder starts in Published.
    IF NOT (NEW.state = 'Draft' OR (NEW.state = 'Published' AND NEW.is_remainder)) THEN
      RAISE EXCEPTION 'opportunity must start in Draft' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT ((OLD.state, NEW.state) IN (
      ('Draft', 'Pending approval'),
      ('Draft', 'Cancelled'),
      ('Pending approval', 'Published'),
      ('Pending approval', 'Draft'),
      ('Published', 'Active'),
      ('Published', 'Cancelled'),
      ('Active', 'Ended'),
      ('Active', 'Cancelled'),
      ('Ended', 'Allocating'),
      ('Ended', 'Closed, no winner'),
      ('Allocating', 'Closed, allocated'),
      ('Allocating', 'Closed, no winner'))) THEN
      RAISE EXCEPTION 'opportunity transition % -> % is not allowed', OLD.state, NEW.state
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.organizer_party_id IS DISTINCT FROM OLD.organizer_party_id
     OR NEW.parent_opportunity_id IS DISTINCT FROM OLD.parent_opportunity_id
     OR NEW.is_remainder IS DISTINCT FROM OLD.is_remainder THEN
    RAISE EXCEPTION 'opportunity ownership and lineage are immutable' USING ERRCODE = 'P0001';
  END IF;

  -- D-016: currency and unit settings are fixed at publication.
  IF OLD.state NOT IN ('Draft', 'Pending approval') AND (
       NEW.transaction_currency IS DISTINCT FROM OLD.transaction_currency
    OR NEW.price_unit IS DISTINCT FROM OLD.price_unit
    OR NEW.quantity_unit IS DISTINCT FROM OLD.quantity_unit) THEN
    RAISE EXCEPTION 'currency and units are locked at publication (D-016)' USING ERRCODE = 'P0001';
  END IF;

  -- D-069: competition parameters and the bound configuration lock at Active.
  IF OLD.parameters_locked_at IS NOT NULL AND (
       NEW.parameters_locked_at IS DISTINCT FROM OLD.parameters_locked_at
    OR NEW.published_parameters IS DISTINCT FROM OLD.published_parameters
    OR NEW.bound_config_version_id IS DISTINCT FROM OLD.bound_config_version_id
    OR NEW.competition_mode IS DISTINCT FROM OLD.competition_mode
    OR NEW.divisible IS DISTINCT FROM OLD.divisible
    OR NEW.qcap IS DISTINCT FROM OLD.qcap
    OR NEW.qmin IS DISTINCT FROM OLD.qmin
    OR NEW.quantity_step IS DISTINCT FROM OLD.quantity_step
    OR NEW.base_price IS DISTINCT FROM OLD.base_price
    OR NEW.price_step IS DISTINCT FROM OLD.price_step
    OR NEW.max_price_step IS DISTINCT FROM OLD.max_price_step
    OR NEW.price_weight IS DISTINCT FROM OLD.price_weight
    OR NEW.quantity_weight IS DISTINCT FROM OLD.quantity_weight
    OR NEW.min_allocation_quantity IS DISTINCT FROM OLD.min_allocation_quantity
    OR NEW.min_total_allocation IS DISTINCT FROM OLD.min_total_allocation
    OR NEW.max_winner_count IS DISTINCT FROM OLD.max_winner_count
    OR NEW.full_completion_required IS DISTINCT FROM OLD.full_completion_required
    OR NEW.automatic_extension_enabled IS DISTINCT FROM OLD.automatic_extension_enabled
    OR NEW.start_time IS DISTINCT FROM OLD.start_time
    OR NEW.end_time IS DISTINCT FROM OLD.end_time
    OR NEW.withdrawal_deadline IS DISTINCT FROM OLD.withdrawal_deadline
    OR NEW.rule_version IS DISTINCT FROM OLD.rule_version) THEN
    RAISE EXCEPTION 'opportunity parameters are locked at Active (D-069)' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER opportunity_guard_trg
  BEFORE INSERT OR UPDATE OR DELETE ON opportunity
  FOR EACH ROW EXECUTE FUNCTION opportunity_guard();

CREATE TABLE opportunity_approval (
  opportunity_approval_id UUID PRIMARY KEY,
  opportunity_id          UUID NOT NULL REFERENCES opportunity (opportunity_id),
  approver_actor_id       TEXT NOT NULL,
  decision                TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  justification           TEXT NULL,
  submitted_at            TIMESTAMPTZ NOT NULL,
  decided_at              TIMESTAMPTZ NOT NULL,
  -- opportunity-publishing.md §2: rejection requires a recorded reason.
  CONSTRAINT opportunity_approval_reject_reason CHECK (
    decision <> 'rejected' OR length(btrim(coalesce(justification, ''))) > 0),
  UNIQUE (opportunity_id, submitted_at, approver_actor_id)
);
CREATE INDEX opportunity_approval_opportunity_idx ON opportunity_approval (opportunity_id, decided_at);

CREATE TABLE opportunity_cancellation (
  cancellation_id           UUID PRIMARY KEY,
  opportunity_id            UUID NOT NULL UNIQUE REFERENCES opportunity (opportunity_id),
  cancelled_by_party_id     UUID NULL,
  cancelled_by_actor_id     TEXT NULL,
  reason                    TEXT NULL,
  cancelled_at              TIMESTAMPTZ NOT NULL,
  counts_toward_self_cancel BOOLEAN NOT NULL DEFAULT FALSE,
  penalty_points            NUMERIC NULL,
  config_version_id         UUID NULL
);

CREATE TABLE opportunity_state_history (
  history_id     UUID PRIMARY KEY,
  opportunity_id UUID NOT NULL REFERENCES opportunity (opportunity_id),
  from_state     TEXT NULL,
  to_state       TEXT NOT NULL,
  actor_type     TEXT NOT NULL CHECK (actor_type IN ('organizer', 'admin', 'system')),
  actor_id       TEXT NULL,
  reason         TEXT NULL,
  correlation_id TEXT NULL,
  occurred_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX opportunity_state_history_idx ON opportunity_state_history (opportunity_id, occurred_at);

CREATE FUNCTION append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER opportunity_state_history_append_only
  BEFORE UPDATE OR DELETE ON opportunity_state_history
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER opportunity_approval_append_only
  BEFORE UPDATE OR DELETE ON opportunity_approval
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();
CREATE TRIGGER opportunity_cancellation_append_only
  BEFORE UPDATE OR DELETE ON opportunity_cancellation
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- D-020 / D-051: the approving transaction locks this row, so concurrent approvals cannot overshoot.
CREATE TABLE organizer_publication_day (
  organizer_party_id UUID NOT NULL,
  platform_day       DATE NOT NULL,
  published_count    INT NOT NULL CHECK (published_count >= 0),
  PRIMARY KEY (organizer_party_id, platform_day)
);

CREATE TABLE outbox_message (
  outbox_id      UUID PRIMARY KEY,
  event_id       UUID NOT NULL UNIQUE,
  aggregate_id   UUID NOT NULL,
  event_type     TEXT NOT NULL,
  schema_version INT NOT NULL,
  payload        JSONB NOT NULL,
  headers        JSONB NULL,
  status         TEXT NOT NULL CHECK (status IN ('pending', 'published', 'failed')),
  created_at     TIMESTAMPTZ NOT NULL,
  published_at   TIMESTAMPTZ NULL,
  attempt_count  INT NOT NULL DEFAULT 0,
  last_error     TEXT NULL
);
CREATE INDEX outbox_message_poll_idx ON outbox_message (status, created_at);
CREATE INDEX outbox_message_aggregate_idx ON outbox_message (aggregate_id);

CREATE TABLE scheduled_job (
  job_id           UUID PRIMARY KEY,
  job_type         TEXT NOT NULL,
  aggregate_id     UUID NULL,
  payload          JSONB NULL,
  run_at           TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('pending', 'leased', 'succeeded', 'failed', 'cancelled')),
  attempt_count    INT NOT NULL DEFAULT 0,
  lease_owner      TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  last_error       TEXT NULL,
  created_at       TIMESTAMPTZ NOT NULL,
  updated_at       TIMESTAMPTZ NOT NULL
);
CREATE INDEX scheduled_job_claim_idx ON scheduled_job (status, run_at);
CREATE INDEX scheduled_job_type_aggregate_idx ON scheduled_job (job_type, aggregate_id);

CREATE TABLE config_local_read_model (
  setting_key       TEXT PRIMARY KEY,
  config_version_id UUID NOT NULL,
  value             JSONB NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL
);
