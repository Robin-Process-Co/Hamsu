/** For tests of other steps on an isolated database: whoever leaves identity evidence on a company account has a matching inquiry too. */
import { query } from "../db";

export async function representativesAreConfirmed(): Promise<void> {
  await query(`CREATE OR REPLACE FUNCTION synthetic_inquiry() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE id UUID := gen_random_uuid();
    BEGIN
      INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation, result, recorded_at)
        SELECT id, verification_case_id, 'national_identity', 'identification_inquiry', 'matched', clock_timestamp() FROM verification_case
        WHERE user_account_id = NEW.user_account_id AND case_kind = 'ceo_kyc' ORDER BY created_at DESC LIMIT 1;
      IF FOUND THEN
        INSERT INTO identity_inquiry_result (verification_check_id, national_code, birth_date, life_status) VALUES (id, NEW.ceo_national_code, '1371/06/18', 'alive');
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER synthetic_inquiry AFTER UPDATE OF ceo_identity_evidence_at ON organization_operator
      FOR EACH ROW WHEN (NEW.ceo_identity_evidence_at IS NOT NULL AND NEW.ceo_national_code IS NOT NULL) EXECUTE FUNCTION synthetic_inquiry();`);
}
