import { query } from "../db";
import { COUNTRY_CODES } from "../validation/legal-entity";
import { identityDocumentPipeline } from "./identity-documents";

/** The three cases of a company, in the order in which every writer holds them. */
export const KINDS = ["company_kyb", "ceo_kyc", "authority"] as const;
export type Kind = (typeof KINDS)[number];

/** The files, as the route names them, with the case each one belongs to. */
export const FOREIGN_COMPANY_FILES = {
  registration: { kind: "company_kyb", code: "company_registration" },
  "ceo-passport": { kind: "ceo_kyc", code: "ceo_passport" },
  "signing-authority": { kind: "authority", code: "signing_authority" },
} as const satisfies Record<string, { kind: Kind; code: string }>;
export type ForeignCompanyFile = keyof typeof FOREIGN_COMPANY_FILES;

/** What the form needs to know about a foreign company. No value that was submitted, and no file name or key. */
export type ForeignCompanyStatus = {
  /** False while the registered CEO has Iranian nationality: that step is not built yet. */
  ceoStepAvailable: boolean;
  submitted: boolean;
  /** False while no virus scanner is configured. */
  uploadsOpen: boolean;
  files: Record<ForeignCompanyFile, "missing" | "scanning" | "clean" | "infected">;
};

/** Null for a company of the Iranian path and for every other account. */
export async function foreignCompanyStatus(userAccountId: string): Promise<ForeignCompanyStatus | null> {
  const { rows } = await query<{ country: string; ceo_nationality: string | null; submitted: boolean }>(
    `SELECT o.country_of_incorporation AS country, op.ceo_nationality_country_code AS ceo_nationality,
            EXISTS (SELECT 1 FROM foreign_company_submission f WHERE f.user_account_id = op.user_account_id) AS submitted
     FROM organization_operator op JOIN organization o USING (organization_id) WHERE op.user_account_id = $1`, [userAccountId]);
  const company = rows[0];
  if (!company || !isForeign(company.country)) return null;
  // The newest file that counts; one that never arrived is as good as none.
  const files = await query<{ document_code: string; scan_status: string }>(
    `SELECT DISTINCT ON (d.document_code) d.document_code, d.scan_status
     FROM verification_document d JOIN verification_case c USING (verification_case_id)
     WHERE c.user_account_id = $1 AND d.document_code = ANY($2) AND d.superseded_at IS NULL AND d.scan_status <> 'lost'
       AND (d.scan_status <> 'receiving' OR d.uploaded_at > NOW() - INTERVAL '5 minutes')
     ORDER BY d.document_code, c.created_at DESC, d.uploaded_at DESC`,
    [userAccountId, Object.values(FOREIGN_COMPANY_FILES).map((file) => file.code)]);
  const stateOf = (name: ForeignCompanyFile) => {
    const status = files.rows.find((row) => row.document_code === FOREIGN_COMPANY_FILES[name].code)?.scan_status;
    return !status ? "missing" : status === "clean" || status === "infected" ? status : "scanning";
  };
  return {
    ceoStepAvailable: company.ceo_nationality !== "IR",
    submitted: company.submitted,
    uploadsOpen: identityDocumentPipeline() !== null,
    files: { registration: stateOf("registration"), "ceo-passport": stateOf("ceo-passport"), "signing-authority": stateOf("signing-authority") },
  };
}

/** Registered outside Iran. A company registered before the country was a code stays on the Iranian path. */
export const isForeign = (country: string): boolean => country !== "IR" && COUNTRY_CODES.has(country);
