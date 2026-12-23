-- Decision D-148: an offer on an opportunity that asks participants for a required declaration
-- or document is accepted only once that participant's compliance is complete.
-- competition-service never reads PG-opportunity (Decision D-061); both facts arrive as events.
ALTER TABLE competition_opportunity
  ADD COLUMN participant_compliance_required BOOLEAN NOT NULL DEFAULT FALSE;

-- Latest known compliance of one participant, from `opportunity.participant_compliance_changed`.
CREATE TABLE participant_compliance (
  opportunity_id  UUID NOT NULL,
  party_id        UUID NOT NULL,
  complete        BOOLEAN NOT NULL,
  -- Time of the event that set this row; an older event never overwrites a newer one.
  event_time      TIMESTAMPTZ NOT NULL,
  source_event_id UUID NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (opportunity_id, party_id)
);
