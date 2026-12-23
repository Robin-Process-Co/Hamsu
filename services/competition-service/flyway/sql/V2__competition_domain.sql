-- PG-competition domain schema. Source: Docs/data-models.md §0.2–§0.4, §4.1–§4.12 (Decision D-145).
-- Forward-only (D-084). V1 is left untouched.

-- D-061: competition-local lock aggregate, one row per opportunity.
CREATE TABLE competition_lock (
  opportunity_id UUID PRIMARY KEY,
  lock_version   BIGINT NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL
);

-- Local copy of published parameters, built from opportunity.published. Never read from PG-opportunity.
CREATE TABLE competition_opportunity (
  opportunity_id               UUID PRIMARY KEY REFERENCES competition_lock (opportunity_id),
  organizer_party_id           UUID NOT NULL,
  competition_mode             TEXT NOT NULL CHECK (competition_mode IN ('auction', 'tender')),
  divisible                    BOOLEAN NOT NULL,
  transaction_currency         TEXT NOT NULL,
  base_price                   NUMERIC NOT NULL CHECK (base_price > 0),
  price_step                   NUMERIC NOT NULL CHECK (price_step > 0),
  max_price_step               NUMERIC NULL CHECK (max_price_step > 0),
  qcap                         NUMERIC NOT NULL CHECK (qcap > 0),
  qmin                         NUMERIC NOT NULL CHECK (qmin > 0),
  quantity_step                NUMERIC NOT NULL CHECK (quantity_step > 0),
  price_weight                 NUMERIC NOT NULL CHECK (price_weight > 0),
  quantity_weight              NUMERIC NOT NULL CHECK (quantity_weight > 0),
  min_allocation_quantity      NUMERIC NULL CHECK (min_allocation_quantity > 0),
  min_total_allocation         NUMERIC NULL CHECK (min_total_allocation > 0),
  max_winner_count             INT NULL CHECK (max_winner_count >= 1),
  full_completion_required     BOOLEAN NOT NULL,
  automatic_extension_enabled  BOOLEAN NOT NULL,
  is_remainder                 BOOLEAN NOT NULL,
  start_time                   TIMESTAMPTZ NOT NULL,
  end_time                     TIMESTAMPTZ NOT NULL,
  withdrawal_deadline          TIMESTAMPTZ NULL,
  rule_version                 TEXT NOT NULL,
  phase                        TEXT NOT NULL CHECK (phase IN ('open', 'closed', 'cancelled')),
  closed_at                    TIMESTAMPTZ NULL,
  outcome                      TEXT NULL CHECK (outcome IN ('allocating', 'closed_allocated', 'closed_no_winner')),
  outcome_reason               TEXT NULL,
  finalization_hold_reason     TEXT NULL,
  remainder_requested_quantity NUMERIC NULL CHECK (remainder_requested_quantity > 0),
  source_event_id              UUID NOT NULL,
  created_at                   TIMESTAMPTZ NOT NULL,
  updated_at                   TIMESTAMPTZ NOT NULL,
  CONSTRAINT competition_opportunity_weights CHECK (price_weight + quantity_weight = 100),
  CONSTRAINT competition_opportunity_window CHECK (end_time > start_time),
  CONSTRAINT competition_opportunity_max_step CHECK (max_price_step IS NULL OR competition_mode = 'auction'),
  CONSTRAINT competition_opportunity_no_chain CHECK (NOT (is_remainder AND automatic_extension_enabled))
);
CREATE INDEX competition_opportunity_phase_end_idx ON competition_opportunity (phase, end_time);

-- D-113: stable alias per (opportunity, participant party); not reused across opportunities.
CREATE TABLE opportunity_participant_alias (
  opportunity_id       UUID NOT NULL REFERENCES competition_lock (opportunity_id),
  participant_party_id UUID NOT NULL,
  anonymous_alias      TEXT NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (opportunity_id, participant_party_id),
  UNIQUE (opportunity_id, anonymous_alias)
);

-- D-105: one offer head per opportunity and participant party.
CREATE TABLE offer (
  offer_id                 UUID PRIMARY KEY,
  opportunity_id           UUID NOT NULL REFERENCES competition_lock (opportunity_id),
  participant_party_id     UUID NOT NULL,
  status                   TEXT NOT NULL CHECK (status IN ('active', 'withdrawn', 'invalidated')),
  current_offer_version_id UUID NULL,
  exit_reason              TEXT NULL,
  exited_at                TIMESTAMPTZ NULL,
  exited_by_actor_id       TEXT NULL,
  created_at               TIMESTAMPTZ NOT NULL,
  updated_at               TIMESTAMPTZ NOT NULL,
  UNIQUE (opportunity_id, participant_party_id)
);
CREATE INDEX offer_opportunity_status_idx ON offer (opportunity_id, status);

-- competition-rules.md §5.6: system-assigned unique sequential registration number.
CREATE SEQUENCE offer_registration_seq AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

-- Accepted versions only. Immutable.
CREATE TABLE offer_version (
  offer_version_id        UUID PRIMARY KEY,
  offer_id                UUID NOT NULL REFERENCES offer (offer_id),
  version_no              INT NOT NULL CHECK (version_no >= 1),
  unit_price              NUMERIC NOT NULL CHECK (unit_price > 0),
  quantity                NUMERIC NOT NULL CHECK (quantity > 0),
  min_acceptable_quantity NUMERIC NULL CHECK (min_acceptable_quantity > 0),
  all_or_nothing          BOOLEAN NOT NULL DEFAULT FALSE,
  submission_time         TIMESTAMPTZ NOT NULL,
  registration_number     BIGINT NOT NULL UNIQUE,
  submitted_by_account_id UUID NULL,
  is_automatic            BOOLEAN NOT NULL DEFAULT FALSE,
  accepted                BOOLEAN NOT NULL DEFAULT TRUE CHECK (accepted),
  created_at              TIMESTAMPTZ NOT NULL,
  UNIQUE (offer_id, version_no),
  CONSTRAINT offer_version_acceptance CHECK (NOT (all_or_nothing AND min_acceptable_quantity IS NOT NULL)),
  CONSTRAINT offer_version_min_within_quantity CHECK (
    min_acceptable_quantity IS NULL OR min_acceptable_quantity <= quantity),
  -- §4.5: submission time is compared at millisecond precision.
  CONSTRAINT offer_version_ms_precision CHECK (submission_time = date_trunc('milliseconds', submission_time))
);
CREATE INDEX offer_version_history_idx ON offer_version (offer_id, version_no DESC);

ALTER TABLE offer
  ADD CONSTRAINT offer_current_version_fk
  FOREIGN KEY (current_offer_version_id) REFERENCES offer_version (offer_version_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER offer_version_append_only
  BEFORE UPDATE OR DELETE ON offer_version
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- Rejected submissions: evidence only. No version number, no registration number.
CREATE TABLE offer_submission_rejection (
  rejection_id            UUID PRIMARY KEY,
  opportunity_id          UUID NOT NULL,
  participant_party_id    UUID NOT NULL,
  offer_id                UUID NULL REFERENCES offer (offer_id),
  attempted_unit_price    TEXT NULL,
  attempted_quantity      TEXT NULL,
  reason_code             TEXT NOT NULL,
  is_automatic            BOOLEAN NOT NULL DEFAULT FALSE,
  submitted_by_account_id UUID NULL,
  submission_time         TIMESTAMPTZ NOT NULL
);
CREATE INDEX offer_submission_rejection_idx
  ON offer_submission_rejection (opportunity_id, participant_party_id, submission_time);
CREATE TRIGGER offer_submission_rejection_append_only
  BEFORE UPDATE OR DELETE ON offer_submission_rejection
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

-- D-106: materialized current ranking, rewritten in the scoring transaction.
CREATE TABLE ranking_entry (
  opportunity_id        UUID NOT NULL REFERENCES competition_lock (opportunity_id),
  offer_id              UUID NOT NULL REFERENCES offer (offer_id),
  offer_version_id      UUID NOT NULL REFERENCES offer_version (offer_version_id),
  participant_party_id  UUID NOT NULL,
  anonymous_alias       TEXT NOT NULL,
  rank_position         INT NOT NULL CHECK (rank_position >= 1),
  score_total           NUMERIC NOT NULL,
  score_price           NUMERIC NOT NULL,
  score_quantity        NUMERIC NOT NULL,
  score_components_json JSONB NULL,
  updated_at            TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (opportunity_id, offer_id),
  UNIQUE (opportunity_id, rank_position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE allocation (
  allocation_id              UUID PRIMARY KEY,
  opportunity_id             UUID NOT NULL REFERENCES competition_lock (opportunity_id),
  offer_id                   UUID NOT NULL REFERENCES offer (offer_id),
  allocation_seq             INT NOT NULL DEFAULT 1,
  participant_party_id       UUID NOT NULL,
  accepted_quantity          NUMERIC NOT NULL CHECK (accepted_quantity > 0),
  unit_price                 NUMERIC NOT NULL CHECK (unit_price > 0),
  rank_at_selection          INT NULL,
  status                     TEXT NOT NULL CHECK (status IN ('provisional', 'finalized', 'released', 'superseded')),
  is_reserve_invitation      BOOLEAN NOT NULL DEFAULT FALSE,
  reservation_expires_at     TIMESTAMPTZ NULL,
  deadline_config_version_id UUID NULL,
  confirmed_at               TIMESTAMPTZ NULL,
  finalized_at               TIMESTAMPTZ NULL,
  released_at                TIMESTAMPTZ NULL,
  release_reason             TEXT NULL,
  created_at                 TIMESTAMPTZ NOT NULL,
  updated_at                 TIMESTAMPTZ NOT NULL,
  UNIQUE (opportunity_id, offer_id, allocation_seq)
);
CREATE INDEX allocation_opportunity_status_idx ON allocation (opportunity_id, status);
CREATE INDEX allocation_participant_idx ON allocation (participant_party_id);
-- §12.3: one offer holds at most one live reservation.
CREATE UNIQUE INDEX allocation_one_live_per_offer_idx
  ON allocation (offer_id) WHERE status IN ('provisional', 'finalized');

-- D-109: one invoice per allocation and liable party, created with the allocation row.
CREATE TABLE invoice (
  invoice_id               UUID PRIMARY KEY,
  allocation_id            UUID NOT NULL REFERENCES allocation (allocation_id),
  liable_party_id          UUID NOT NULL,
  liable_side              TEXT NOT NULL CHECK (liable_side IN ('organizer', 'winning_participant')),
  opportunity_id           UUID NOT NULL,
  currency                 TEXT NOT NULL DEFAULT 'IRR' CHECK (currency = 'IRR'),
  fee_basis_amount         NUMERIC NOT NULL CHECK (fee_basis_amount >= 0),
  fee_amount_irr           NUMERIC NOT NULL CHECK (fee_amount_irr >= 0),
  fee_rate_percent         NUMERIC NOT NULL CHECK (fee_rate_percent >= 0),
  tariff_model             TEXT NOT NULL CHECK (tariff_model IN ('fixed', 'tiered')),
  tariff_config_version_id UUID NOT NULL,
  status                   TEXT NOT NULL CHECK (status IN ('issued', 'debt_posted', 'partially_paid', 'settled', 'voided')),
  fx_rate                  NUMERIC NULL,
  fx_fixation_at           TIMESTAMPTZ NULL,
  fx_source                TEXT NULL,
  issued_at                TIMESTAMPTZ NOT NULL,
  debt_posted_at           TIMESTAMPTZ NULL,
  settled_at               TIMESTAMPTZ NULL,
  updated_at               TIMESTAMPTZ NOT NULL,
  UNIQUE (allocation_id, liable_party_id),
  UNIQUE (allocation_id, liable_side)
);
CREATE INDEX invoice_liable_status_idx ON invoice (liable_party_id, status);
CREATE INDEX invoice_opportunity_idx ON invoice (opportunity_id);

CREATE TABLE automatic_bid_instruction (
  instruction_id           UUID PRIMARY KEY,
  opportunity_id           UUID NOT NULL REFERENCES competition_lock (opportunity_id),
  participant_party_id     UUID NOT NULL,
  enabled                  BOOLEAN NOT NULL,
  limit_price              NUMERIC NULL CHECK (limit_price > 0),
  interval_seconds         INT NULL CHECK (interval_seconds > 0),
  status                   TEXT NOT NULL CHECK (status IN ('active', 'stopped', 'exhausted')),
  next_check_at            TIMESTAMPTZ NULL,
  stop_reason              TEXT NULL,
  configured_by_account_id UUID NULL,
  created_at               TIMESTAMPTZ NOT NULL,
  updated_at               TIMESTAMPTZ NOT NULL,
  UNIQUE (opportunity_id, participant_party_id),
  CONSTRAINT automatic_bid_enabled_matches_status CHECK (enabled = (status = 'active'))
);

-- competition-rules.md §6.7: queue-entry numbers are distinct from registration numbers.
CREATE SEQUENCE autobid_queue_entry_seq AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

-- §9.3 / §17: end-of-competition record, written once.
CREATE TABLE competition_closure_record (
  opportunity_id UUID PRIMARY KEY REFERENCES competition_lock (opportunity_id),
  closed_at      TIMESTAMPTZ NOT NULL,
  rule_version   TEXT NOT NULL,
  record         JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL
);
CREATE TRIGGER competition_closure_record_append_only
  BEFORE UPDATE OR DELETE ON competition_closure_record
  FOR EACH ROW EXECUTE FUNCTION append_only_guard();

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
