-- Rows as a V2 database holds them, written before V3 (display labels), V4 (participant
-- compliance) and V5 (automatic-bidding hold) exist. Used by the CI upgrade check together with upgrade-verify.sql.
-- One transaction: offer.current_offer_version_id is a deferred foreign key to offer_version.
BEGIN;

INSERT INTO competition_lock (opportunity_id, lock_version, updated_at)
VALUES ('0a000000-0000-4000-8000-000000000001', 3, TIMESTAMPTZ '2026-11-01T10:00:00Z');

INSERT INTO competition_opportunity (
  opportunity_id, organizer_party_id, competition_mode, divisible, transaction_currency, base_price, price_step,
  qcap, qmin, quantity_step, price_weight, quantity_weight, full_completion_required, automatic_extension_enabled,
  is_remainder, start_time, end_time, rule_version, phase, source_event_id, created_at, updated_at)
VALUES (
  '0a000000-0000-4000-8000-000000000001', '0b000000-0000-4000-8000-000000000001', 'auction', TRUE, 'IRR', 1000, 50,
  100, 10, 5, 70, 30, FALSE, FALSE,
  FALSE, TIMESTAMPTZ '2026-11-01T10:00:00Z', TIMESTAMPTZ '2026-11-04T10:00:00Z', 'rules-1', 'open',
  '0c000000-0000-4000-8000-000000000001', TIMESTAMPTZ '2026-11-01T09:00:00Z', TIMESTAMPTZ '2026-11-01T09:00:00Z');

INSERT INTO offer (offer_id, opportunity_id, participant_party_id, status, current_offer_version_id, created_at, updated_at)
VALUES ('0d000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000001', '0e000000-0000-4000-8000-000000000001',
        'active', '0f000000-0000-4000-8000-000000000001', TIMESTAMPTZ '2026-11-01T10:05:00Z', TIMESTAMPTZ '2026-11-01T10:05:00Z');

INSERT INTO offer_version (offer_version_id, offer_id, version_no, unit_price, quantity, submission_time, registration_number, created_at)
VALUES ('0f000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-000000000001', 1, 1100, 40,
        TIMESTAMPTZ '2026-11-01T10:05:00.123Z', nextval('offer_registration_seq'), TIMESTAMPTZ '2026-11-01T10:05:00.123Z');

INSERT INTO ranking_entry (opportunity_id, offer_id, offer_version_id, participant_party_id, anonymous_alias, rank_position,
                           score_total, score_price, score_quantity, updated_at)
VALUES ('0a000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-000000000001', '0f000000-0000-4000-8000-000000000001',
        '0e000000-0000-4000-8000-000000000001', 'P-1', 1, 82, 70, 12, TIMESTAMPTZ '2026-11-01T10:05:00.123Z');

-- Automatic-bidding instructions as they were before a hold reason existed (V5, Decision D-152).
INSERT INTO automatic_bid_instruction (instruction_id, opportunity_id, participant_party_id, enabled, limit_price, interval_seconds,
                                       status, next_check_at, stop_reason, configured_by_account_id, created_at, updated_at)
VALUES ('0a100000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000001', '0e000000-0000-4000-8000-000000000001',
        TRUE, 1500, 30, 'active', TIMESTAMPTZ '2026-11-01T10:06:00Z', NULL, '0a200000-0000-4000-8000-000000000001',
        TIMESTAMPTZ '2026-11-01T10:05:30Z', TIMESTAMPTZ '2026-11-01T10:05:30Z'),
       ('0a100000-0000-4000-8000-000000000002', '0a000000-0000-4000-8000-000000000001', '0e000000-0000-4000-8000-000000000002',
        FALSE, 1400, 30, 'exhausted', NULL, 'no_first_rank_price', '0a200000-0000-4000-8000-000000000002',
        TIMESTAMPTZ '2026-11-01T10:05:40Z', TIMESTAMPTZ '2026-11-01T10:07:00Z');

COMMIT;
