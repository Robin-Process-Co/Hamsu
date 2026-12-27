-- Test fixture for the V10 gate (Decision D-180): one synthetic invoice row in a database at V9.
-- The referenced allocation does not exist, so foreign keys are switched off for this session
-- only; everything else about the row is checked as usual. Isolated test database only.
SET session_replication_role = replica;
INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, currency, fee_basis_amount,
                     fee_amount_irr, fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at)
VALUES ('1f000000-0000-4000-8000-000000000001', '1a000000-0000-4000-8000-000000000001', '1b000000-0000-4000-8000-000000000001',
        'organizer', '1c000000-0000-4000-8000-000000000001', 'IRR', 140000, 1400, 1, 'fixed',
        '1d000000-0000-4000-8000-000000000001', 'issued', TIMESTAMPTZ '2026-11-04T10:00:00Z', TIMESTAMPTZ '2026-11-04T10:00:00Z');
SET session_replication_role = DEFAULT;
