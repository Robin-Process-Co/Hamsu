-- Read-only duplicate assessment for PG-identity (Decision D-172). Counts only: no identifier,
-- name or id is returned. Run as the read-only identity role after migration V12:
--   psql -v ON_ERROR_STOP=1 -X -f trading-party-duplicate-assessment.sql
SELECT measure, total FROM (
  SELECT 1 AS n, 'organizations' AS measure, count(*) AS total FROM organization
  UNION ALL SELECT 2, 'organizations_without_company_national_id', count(*) FROM organization WHERE company_national_id IS NULL
  UNION ALL SELECT 3, 'organizations_not_incorporated_in_ir', count(*) FROM organization WHERE country_of_incorporation <> 'IR'
  UNION ALL SELECT 4, 'organizations_linked_to_a_trading_party', count(*) FROM organization WHERE trading_party_id IS NOT NULL
  UNION ALL SELECT 5, 'organizations_approved_but_not_linked', count(*) FROM organization o
    WHERE o.trading_party_id IS NULL AND EXISTS (
      SELECT 1 FROM verification_case c WHERE c.party_id = o.organization_id AND c.case_kind = 'company_kyb' AND c.status = 'approved')
  UNION ALL SELECT 6, 'company_national_ids_on_several_organizations', count(*) FROM (
      SELECT 1 FROM organization WHERE company_national_id IS NOT NULL GROUP BY company_national_id HAVING count(*) > 1) d
  UNION ALL SELECT 7, 'company_national_ids_approved_on_several_organizations', count(*) FROM (
      SELECT 1 FROM organization o WHERE o.company_national_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM verification_case c WHERE c.party_id = o.organization_id AND c.case_kind = 'company_kyb' AND c.status = 'approved')
      GROUP BY o.company_national_id HAVING count(*) > 1) d
  -- A signal for manual review only: a registration number is not an identity key.
  UNION ALL SELECT 8, 'registration_numbers_on_several_organizations', count(*) FROM (
      SELECT 1 FROM organization WHERE registration_number IS NOT NULL
      GROUP BY country_of_incorporation, registration_number HAVING count(*) > 1) d
  UNION ALL SELECT 9, 'approved_companies_whose_last_registry_answer_did_not_pass', count(*) FROM verification_case c
    WHERE c.case_kind = 'company_kyb' AND c.status = 'approved' AND COALESCE((
      SELECT k.result FROM verification_check k
      WHERE k.verification_case_id = c.verification_case_id AND k.check_purpose = 'company_registration'
      ORDER BY k.recorded_at DESC LIMIT 1), 'none') <> 'passed'
  UNION ALL SELECT 10, 'organizations_with_several_registering_accounts', count(*) FROM (
      SELECT 1 FROM organization_operator GROUP BY organization_id HAVING count(*) > 1) d
  UNION ALL SELECT 11, 'active_memberships', count(*) FROM organization_membership WHERE status = 'active'
  UNION ALL SELECT 12, 'active_representatives', count(*) FROM representative_authority WHERE is_active_v1
  UNION ALL SELECT 13, 'accounts_representing_several_organizations', count(*) FROM (
      SELECT 1 FROM representative_authority WHERE is_active_v1 GROUP BY user_account_id HAVING count(*) > 1) d
  UNION ALL SELECT 14, 'persons_approved_but_not_linked', count(*) FROM iranian_national_identity i
    WHERE i.trading_party_id IS NULL AND EXISTS (
      SELECT 1 FROM verification_case c WHERE c.user_account_id = i.user_account_id
        AND c.case_kind = 'iranian_individual_kyc' AND c.status = 'approved')
) t ORDER BY n;
