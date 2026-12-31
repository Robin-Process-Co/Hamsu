import type { StartRegistrationDto } from "./dto/registration.dto";

/**
 * Registration payload rules (user-registration-authentication.md §2.4, TASK 13C).
 *
 * Only the fields that apply to the selected category are kept, so data typed in an abandoned
 * category never reaches the registration request. Legal-entity data is structured; a request
 * stored before V10 may still carry the legacy free text and completes unchanged.
 */
const COMMON = ["category", "email", "termsAccepted", "termsVersion", "privacyVersion", "legalLanguage"] as const;
const BY_CATEGORY = {
  iranian_individual: ["individualOrigin", "firstName", "lastName", "nationalId", "mobile"],
  non_iranian_individual: ["individualOrigin", "firstName", "lastName", "nationality"],
  legal_entity_operator: [
    "legalName",
    "countryOfIncorporation",
    "companyType",
    "companyTypeOther",
    "registrationNumber",
    "registrationDate",
    "ceoFirstName",
    "ceoLastName",
    "ceoNationality",
  ],
} as const;

export type AccountCategoryKey = keyof typeof BY_CATEGORY;

export function accountCategoryOf(body: Pick<StartRegistrationDto, "category" | "individualOrigin">): AccountCategoryKey {
  if (body.category === "legal_entity") return "legal_entity_operator";
  return body.individualOrigin === "non_iranian" ? "non_iranian_individual" : "iranian_individual";
}

export function pickRegistrationFields(body: Record<string, unknown>, category: AccountCategoryKey): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of [...COMMON, ...BY_CATEGORY[category]]) {
    const value = body[key];
    if (value === undefined || value === null || value === "") continue;
    // A free-form "other" description only accompanies the `other` company type.
    if (key === "companyTypeOther" && body.companyType !== "other") continue;
    out[key] = value;
  }
  return out;
}

type StoredLegalEntity = {
  legalName?: string;
  countryOfIncorporation?: string;
  companyType?: string;
  companyTypeOther?: string;
  registrationNumber?: string;
  registrationDate?: string;
  ceoFirstName?: string;
  ceoLastName?: string;
  ceoNationality?: string;
  /** Legacy (pre-V10) free text; kept verbatim, never parsed. */
  companyRegistrationInfo?: string;
  ceoFullName?: string;
  ceoIdentityInfo?: string;
};

/** Column values for `organization` and `organization_operator` from a stored request payload. */
export function legalEntityColumns(payload: StoredLegalEntity) {
  const structured = typeof payload.companyType === "string" && payload.companyType.length > 0;
  if (!structured) {
    return {
      organization: {
        registration_data_format: "legacy_text",
        company_registration_info: payload.companyRegistrationInfo ?? null,
        company_type: null,
        company_type_other: null,
        registration_number: null,
        registration_date: null,
      },
      operator: {
        ceo_full_name: payload.ceoFullName ?? "",
        ceo_identity_info: payload.ceoIdentityInfo ?? null,
        ceo_first_name: null,
        ceo_last_name: null,
        ceo_nationality_country_code: null,
      },
    };
  }
  const first = (payload.ceoFirstName ?? "").trim();
  const last = (payload.ceoLastName ?? "").trim();
  return {
    organization: {
      registration_data_format: "structured",
      company_registration_info: null,
      company_type: payload.companyType,
      company_type_other: payload.companyType === "other" ? payload.companyTypeOther ?? null : null,
      registration_number: payload.registrationNumber ?? null,
      registration_date: payload.registrationDate || null,
    },
    operator: {
      // Display composition of the two names the applicant typed; not a separate fact.
      ceo_full_name: `${first} ${last}`.trim(),
      ceo_identity_info: null,
      ceo_first_name: first,
      ceo_last_name: last,
      ceo_nationality_country_code: payload.ceoNationality ?? null,
    },
  };
}
