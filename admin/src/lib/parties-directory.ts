import { identityReadQuery } from "./identity-read-db";
import {
  displayName,
  maskE164,
  maskEmail,
  maskLastFour,
} from "./parties-mask";
import {
  applicableUserCaseKind,
  firstQueryValue,
  isUuid,
  parsePartiesPage,
  rejectSensitiveSearch,
  ACCOUNT_STATUSES,
  CASE_STATUSES,
  ORG_STATUSES,
  USER_CATEGORIES,
  USER_LIFECYCLES,
  PartiesValidationError,
} from "./parties-query";

export type UserListItem = {
  userAccountId: string;
  accountCategory: string;
  displayName: string | null;
  emailMasked: string;
  registrationLifecycle: string;
  status: string;
  emailVerified: boolean;
  passwordConfigured: boolean;
  kycCaseStatus: string;
  createdAt: string;
};

export type OrganizationListItem = {
  organizationId: string;
  legalName: string;
  countryOfIncorporation: string;
  registrationNumber: string | null;
  status: string;
  isForeign: boolean;
  kybStatus: string;
  registeringOperatorId: string | null;
  registeringOperatorEmailMasked: string | null;
  createdAt: string;
};

function asIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return new Date(value).toISOString();
}

function likePrefix(value: string): string {
  return `${value.replace(/[%_\\]/g, "\\$&")}%`;
}

function inAllowlist(value: string, allow: readonly string[]): boolean {
  return allow.includes(value);
}

export async function listUsers(query: Record<string, unknown>): Promise<{
  items: UserListItem[];
  total: number;
  limit: number;
  offset: number;
  filterNames: string[];
}> {
  rejectSensitiveSearch(query);
  const page = parsePartiesPage(query);
  const q = firstQueryValue(query.q);
  const category = firstQueryValue(query.accountCategory);
  const lifecycle = firstQueryValue(query.registrationLifecycle);
  const status = firstQueryValue(query.status);
  const emailVerified = firstQueryValue(query.emailVerified);
  const kycCaseStatus = firstQueryValue(query.kycCaseStatus);
  const filterNames: string[] = [];

  const where: string[] = ["TRUE"];
  const params: unknown[] = [];

  if (q) {
    filterNames.push("q");
    if (isUuid(q)) {
      params.push(q);
      where.push(`ua.user_account_id = $${params.length}`);
    } else {
      params.push(likePrefix(q.toLowerCase()));
      const emailIdx = params.length;
      params.push(likePrefix(q));
      const nameIdx = params.length;
      where.push(
        `(lower(ua.email) LIKE $${emailIdx} ESCAPE '\\' OR ua.first_name ILIKE $${nameIdx} ESCAPE '\\' OR ua.last_name ILIKE $${nameIdx} ESCAPE '\\')`,
      );
    }
  }
  if (category) {
    if (!inAllowlist(category, USER_CATEGORIES)) {
      throw new PartiesValidationError("Unsupported accountCategory");
    }
    filterNames.push("accountCategory");
    params.push(category);
    where.push(`ua.account_category = $${params.length}`);
  }
  if (lifecycle) {
    if (!inAllowlist(lifecycle, USER_LIFECYCLES)) {
      throw new PartiesValidationError("Unsupported registrationLifecycle");
    }
    filterNames.push("registrationLifecycle");
    params.push(lifecycle);
    where.push(`ua.registration_lifecycle = $${params.length}`);
  }
  if (status) {
    if (!inAllowlist(status, ACCOUNT_STATUSES)) {
      throw new PartiesValidationError("Unsupported status");
    }
    filterNames.push("status");
    params.push(status);
    where.push(`ua.status = $${params.length}`);
  }
  if (emailVerified) {
    if (emailVerified !== "true" && emailVerified !== "false") {
      throw new PartiesValidationError("emailVerified must be true or false");
    }
    filterNames.push("emailVerified");
    where.push(
      emailVerified === "true"
        ? "ua.email_verified_at IS NOT NULL"
        : "ua.email_verified_at IS NULL",
    );
  }
  if (kycCaseStatus) {
    if (!inAllowlist(kycCaseStatus, CASE_STATUSES)) {
      throw new PartiesValidationError("Unsupported kycCaseStatus");
    }
    filterNames.push("kycCaseStatus");
    if (kycCaseStatus === "no_case") {
      where.push("vc.status IS NULL");
    } else {
      params.push(kycCaseStatus);
      where.push(`vc.status = $${params.length}`);
    }
  }

  const fromSql = `
    FROM user_account ua
    LEFT JOIN LATERAL (
      SELECT c.status
      FROM verification_case c
      WHERE c.user_account_id = ua.user_account_id
        AND c.case_kind = CASE ua.account_category
          WHEN 'iranian_individual' THEN 'iranian_individual_kyc'
          WHEN 'non_iranian_individual' THEN 'non_iranian_identity'
          ELSE 'ceo_kyc'
        END
      ORDER BY c.updated_at DESC
      LIMIT 1
    ) vc ON TRUE
    WHERE ${where.join(" AND ")}
  `;

  const count = await identityReadQuery<{ count: string }>(
    `SELECT COUNT(*)::text AS count ${fromSql}`,
    params,
  );
  params.push(page.limit, page.offset);
  const rows = await identityReadQuery<{
    user_account_id: string;
    account_category: string;
    first_name: string | null;
    last_name: string | null;
    email: string;
    registration_lifecycle: string;
    status: string;
    email_verified_at: Date | null;
    password_set_at: Date | null;
    kyc_case_status: string | null;
    created_at: Date;
  }>(
    `SELECT ua.user_account_id, ua.account_category, ua.first_name, ua.last_name, ua.email,
            ua.registration_lifecycle, ua.status, ua.email_verified_at, ua.password_set_at,
            vc.status AS kyc_case_status, ua.created_at
     ${fromSql}
     ORDER BY ua.created_at DESC, ua.user_account_id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    total: Number(count.rows[0]?.count || 0),
    limit: page.limit,
    offset: page.offset,
    filterNames,
    items: rows.rows.map((row) => ({
      userAccountId: row.user_account_id,
      accountCategory: row.account_category,
      displayName: displayName(row.first_name, row.last_name),
      emailMasked: maskEmail(row.email),
      registrationLifecycle: row.registration_lifecycle,
      status: row.status,
      emailVerified: Boolean(row.email_verified_at),
      passwordConfigured: Boolean(row.password_set_at),
      kycCaseStatus: row.kyc_case_status || "no_case",
      createdAt: asIso(row.created_at) || "",
    })),
  };
}

export async function listOrganizations(query: Record<string, unknown>): Promise<{
  items: OrganizationListItem[];
  total: number;
  limit: number;
  offset: number;
  filterNames: string[];
}> {
  rejectSensitiveSearch(query);
  const page = parsePartiesPage(query);
  const q = firstQueryValue(query.q);
  const status = firstQueryValue(query.status);
  const isForeign = firstQueryValue(query.isForeign);
  const kybStatus = firstQueryValue(query.kybStatus);
  const kybCaseStatus = firstQueryValue(query.kybCaseStatus);
  const filterNames: string[] = [];
  const where: string[] = ["TRUE"];
  const params: unknown[] = [];

  if (q) {
    filterNames.push("q");
    if (isUuid(q)) {
      params.push(q);
      where.push(`o.organization_id = $${params.length}`);
    } else {
      params.push(likePrefix(q));
      const nameIdx = params.length;
      params.push(q);
      const regIdx = params.length;
      where.push(
        `(o.legal_name ILIKE $${nameIdx} ESCAPE '\\' OR o.registration_number = $${regIdx})`,
      );
    }
  }
  if (status) {
    if (!inAllowlist(status, ORG_STATUSES)) {
      throw new PartiesValidationError("Unsupported status");
    }
    filterNames.push("status");
    params.push(status);
    where.push(`o.status = $${params.length}`);
  }
  if (isForeign) {
    if (isForeign !== "true" && isForeign !== "false") {
      throw new PartiesValidationError("isForeign must be true or false");
    }
    filterNames.push("isForeign");
    params.push(isForeign === "true");
    where.push(`o.is_foreign = $${params.length}`);
  }
  if (kybStatus) {
    filterNames.push("kybStatus");
    params.push(kybStatus);
    where.push(`o.kyb_status = $${params.length}`);
  }
  if (kybCaseStatus) {
    if (!inAllowlist(kybCaseStatus, CASE_STATUSES)) {
      throw new PartiesValidationError("Unsupported kybCaseStatus");
    }
    filterNames.push("kybCaseStatus");
    if (kybCaseStatus === "no_case") {
      where.push("vc.status IS NULL");
    } else {
      params.push(kybCaseStatus);
      where.push(`vc.status = $${params.length}`);
    }
  }

  const fromSql = `
    FROM organization o
    LEFT JOIN LATERAL (
      SELECT operator.user_account_id
      FROM organization_operator operator
      WHERE operator.organization_id = o.organization_id
      ORDER BY operator.created_at ASC, operator.user_account_id ASC
      LIMIT 1
    ) oo ON TRUE
    LEFT JOIN user_account op ON op.user_account_id = oo.user_account_id
    LEFT JOIN LATERAL (
      SELECT c.status
      FROM verification_case c
      WHERE c.party_type = 'legal_entity'
        AND c.party_id = o.organization_id
        AND c.case_kind = 'company_kyb'
      ORDER BY c.updated_at DESC
      LIMIT 1
    ) vc ON TRUE
    WHERE ${where.join(" AND ")}
  `;

  const count = await identityReadQuery<{ count: string }>(
    `SELECT COUNT(*)::text AS count ${fromSql}`,
    params,
  );
  params.push(page.limit, page.offset);
  const rows = await identityReadQuery<{
    organization_id: string;
    legal_name: string;
    country_of_incorporation: string;
    registration_number: string | null;
    status: string;
    is_foreign: boolean;
    kyb_status: string;
    registering_operator_id: string | null;
    registering_operator_email: string | null;
    created_at: Date;
  }>(
    `SELECT o.organization_id, o.legal_name, o.country_of_incorporation, o.registration_number,
            o.status, o.is_foreign, o.kyb_status, oo.user_account_id AS registering_operator_id,
            op.email AS registering_operator_email, o.created_at
     ${fromSql}
     ORDER BY o.created_at DESC, o.organization_id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    total: Number(count.rows[0]?.count || 0),
    limit: page.limit,
    offset: page.offset,
    filterNames,
    items: rows.rows.map((row) => ({
      organizationId: row.organization_id,
      legalName: row.legal_name,
      countryOfIncorporation: row.country_of_incorporation,
      registrationNumber: row.registration_number,
      status: row.status,
      isForeign: Boolean(row.is_foreign),
      kybStatus: row.kyb_status,
      registeringOperatorId: row.registering_operator_id,
      registeringOperatorEmailMasked: row.registering_operator_email
        ? maskEmail(row.registering_operator_email)
        : null,
      createdAt: asIso(row.created_at) || "",
    })),
  };
}

export async function getUserDetail(
  userAccountId: string,
  options: { includeAuditHistory: boolean },
): Promise<Record<string, unknown> | null> {
  if (!isUuid(userAccountId)) {
    throw new PartiesValidationError("userAccountId must be a UUID");
  }
  const account = await identityReadQuery<{
    user_account_id: string;
    account_category: string;
    email: string;
    email_verified_at: Date | null;
    password_set_at: Date | null;
    first_name: string | null;
    last_name: string | null;
    nationality_country_code: string | null;
    registration_lifecycle: string;
    status: string;
    is_foreign: boolean;
    created_at: Date;
    updated_at: Date;
    deactivated_at: Date | null;
    deactivation_reason: string | null;
  }>(
    `SELECT user_account_id, account_category, email, email_verified_at, password_set_at,
            first_name, last_name, nationality_country_code, registration_lifecycle, status,
            is_foreign, created_at, updated_at, deactivated_at, deactivation_reason
     FROM user_account
     WHERE user_account_id = $1`,
    [userAccountId],
  );
  const row = account.rows[0];
  if (!row) return null;

  const national = await identityReadQuery<{ national_id_number: string }>(
    `SELECT national_id_number FROM iranian_national_identity WHERE user_account_id = $1`,
    [userAccountId],
  );
  const passport = await identityReadQuery<{
    country_of_issuance: string;
    passport_number: string;
    is_current: boolean;
  }>(
    `SELECT country_of_issuance, passport_number, is_current
     FROM passport_document
     WHERE user_account_id = $1 AND is_current = TRUE AND superseded_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [userAccountId],
  );
  const mobile = await identityReadQuery<{
    e164_number: string;
    country_code: string;
    ownership_match_status: string;
    access_verified_at: Date | null;
    manually_verified_at: Date | null;
    sms_delivery_supported: boolean | null;
    usable_for_recovery: boolean;
  }>(
    `SELECT e164_number, country_code, ownership_match_status, access_verified_at,
            manually_verified_at, sms_delivery_supported, usable_for_recovery
     FROM mobile_contact
     WHERE user_account_id = $1
     ORDER BY is_primary DESC, recorded_at ASC
     LIMIT 1`,
    [userAccountId],
  );
  // The newest version of each published text that this account accepted (D-347).
  const accepted = await identityReadQuery<{ kind: string; version: string; accepted_at: Date }>(
    `SELECT DISTINCT ON (t.kind) t.kind, t.version_number::text AS version, a.accepted_at
     FROM legal_text_acceptance a JOIN legal_text_version t USING (legal_text_version_id)
     WHERE a.user_account_id = $1
     ORDER BY t.kind, t.version_number DESC`,
    [userAccountId],
  );
  const acceptedText = (kind: string) => accepted.rows.find((row) => row.kind === kind);
  const cases = await identityReadQuery<{
    verification_case_id: string;
    case_kind: string;
    status: string;
    updated_at: Date;
  }>(
    `SELECT verification_case_id, case_kind, status, updated_at
     FROM verification_case
     WHERE user_account_id = $1
     ORDER BY updated_at DESC`,
    [userAccountId],
  );
  const checks = await identityReadQuery<{
    verification_case_id: string;
    check_purpose: string;
    result: string;
    recorded_at: Date;
  }>(
    `SELECT vc.verification_case_id, vc.check_purpose, vc.result, vc.recorded_at
     FROM verification_check vc
     INNER JOIN verification_case c ON c.verification_case_id = vc.verification_case_id
     WHERE c.user_account_id = $1
     ORDER BY vc.recorded_at DESC`,
    [userAccountId],
  );
  const operator = await identityReadQuery<{ organization_id: string }>(
    `SELECT organization_id FROM organization_operator WHERE user_account_id = $1`,
    [userAccountId],
  );
  const memberships = await identityReadQuery<{
    membership_id: string;
    organization_id: string;
    status: string;
  }>(
    `SELECT membership_id, organization_id, status
     FROM organization_membership
     WHERE user_account_id = $1
     ORDER BY created_at DESC`,
    [userAccountId],
  );
  const ceoLinks = await identityReadQuery<{
    organization_ceo_link_id: string;
    organization_id: string;
    relationship_status: string;
  }>(
    `SELECT organization_ceo_link_id, organization_id, relationship_status
     FROM organization_ceo_link
     WHERE ceo_user_account_id = $1
     ORDER BY created_at DESC`,
    [userAccountId],
  );
  const authorities = await identityReadQuery<{
    representative_authority_id: string;
    organization_id: string;
    status: string;
    is_active_v1: boolean;
    signing_authority_status: string;
  }>(
    `SELECT representative_authority_id, organization_id, status, is_active_v1, signing_authority_status
     FROM representative_authority
     WHERE user_account_id = $1
     ORDER BY created_at DESC`,
    [userAccountId],
  );

  return {
    userAccountId: row.user_account_id,
    accountCategory: row.account_category,
    displayName: displayName(row.first_name, row.last_name),
    firstName: row.first_name,
    lastName: row.last_name,
    nationalityCountryCode: row.nationality_country_code,
    isForeign: Boolean(row.is_foreign),
    email: row.email,
    emailVerified: Boolean(row.email_verified_at),
    emailVerifiedAt: asIso(row.email_verified_at),
    passwordConfigured: Boolean(row.password_set_at),
    passwordSetAt: asIso(row.password_set_at),
    registrationLifecycle: row.registration_lifecycle,
    status: row.status,
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
    deactivatedAt: asIso(row.deactivated_at),
    deactivationReason: row.deactivation_reason,
    nationalIdMasked: maskLastFour(national.rows[0]?.national_id_number),
    passport: passport.rows[0]
      ? {
          countryOfIssuance: passport.rows[0].country_of_issuance,
          passportNumberMasked: maskLastFour(passport.rows[0].passport_number),
          isCurrent: Boolean(passport.rows[0].is_current),
        }
      : null,
    termsAcceptance: accepted.rows.length > 0
      ? {
          termsVersion: acceptedText("terms")?.version ?? null,
          privacyVersion: acceptedText("privacy")?.version ?? null,
          acceptedAt: asIso(new Date(Math.max(...accepted.rows.map((row) => row.accepted_at.getTime())))),
        }
      : null,
    mobile: mobile.rows[0]
      ? {
          recorded: true,
          e164Masked: maskE164(mobile.rows[0].e164_number),
          countryCode: mobile.rows[0].country_code,
          ownershipMatchStatus: mobile.rows[0].ownership_match_status,
          accessVerified: Boolean(mobile.rows[0].access_verified_at),
          manuallyVerified: Boolean(mobile.rows[0].manually_verified_at),
          smsDeliverySupported: mobile.rows[0].sms_delivery_supported,
          usableForRecovery: Boolean(mobile.rows[0].usable_for_recovery),
        }
      : {
          recorded: false,
          e164Masked: null,
          ownershipMatchStatus: "not_recorded",
          accessVerified: false,
          manuallyVerified: false,
          smsDeliverySupported: null,
          usableForRecovery: false,
        },
    applicableKycCaseKind: applicableUserCaseKind(row.account_category),
    verificationCases: cases.rows.map((item) => ({
      verificationCaseId: item.verification_case_id,
      caseKind: item.case_kind,
      status: item.status,
      updatedAt: asIso(item.updated_at),
    })),
    verificationChecks: checks.rows.map((item) => ({
      verificationCaseId: item.verification_case_id,
      checkPurpose: item.check_purpose,
      result: item.result,
      recordedAt: asIso(item.recorded_at),
    })),
    organizationOperator:
      operator.rows[0] == null
        ? { recorded: false, organizationId: null }
        : { recorded: true, organizationId: operator.rows[0].organization_id },
    memberships: memberships.rows.map((item) => ({
      membershipId: item.membership_id,
      organizationId: item.organization_id,
      status: item.status,
    })),
    ceoRelationships: ceoLinks.rows.map((item) => ({
      organizationCeoLinkId: item.organization_ceo_link_id,
      organizationId: item.organization_id,
      relationshipStatus: item.relationship_status,
    })),
    representativeAuthorities: authorities.rows.map((item) => ({
      representativeAuthorityId: item.representative_authority_id,
      organizationId: item.organization_id,
      status: item.status,
      isActiveV1: Boolean(item.is_active_v1),
      signingAuthorityStatus: item.signing_authority_status,
    })),
    participationEligibility: {
      available: false,
      reason: "No approved Admin eligibility source is active",
    },
    mainAccessPolicy: {
      activated: false,
      reason: "D-138 is not activated",
    },
    verificationDecisionHistory: {
      available: false,
      reason: "Verification-decision history visibility is unresolved",
    },
    auditHistory: options.includeAuditHistory
      ? { available: true, source: "admin_panel_audit" }
      : { available: false, reason: "audit:view required" },
  };
}

export async function getOrganizationDetail(
  organizationId: string,
  options: { includeOperatorAccount: boolean; includeAuditHistory: boolean },
): Promise<Record<string, unknown> | null> {
  if (!isUuid(organizationId)) {
    throw new PartiesValidationError("organizationId must be a UUID");
  }
  const org = await identityReadQuery<{
    organization_id: string;
    legal_name: string;
    country_of_incorporation: string;
    registration_number: string | null;
    registration_data_format: string;
    company_type: string | null;
    company_type_other: string | null;
    registration_date: string | null;
    status: string;
    is_foreign: boolean;
    kyb_status: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT organization_id, legal_name, country_of_incorporation, registration_number,
            registration_data_format, company_type, company_type_other,
            to_char(registration_date, 'YYYY-MM-DD') AS registration_date,
            status, is_foreign, kyb_status, created_at, updated_at
     FROM organization
     WHERE organization_id = $1`,
    [organizationId],
  );
  const row = org.rows[0];
  if (!row) return null;

  const operator = await identityReadQuery<{
    user_account_id: string;
    email: string;
    account_category: string;
  }>(
    `SELECT oo.user_account_id, ua.email, ua.account_category
     FROM organization_operator oo
     INNER JOIN user_account ua ON ua.user_account_id = oo.user_account_id
     WHERE oo.organization_id = $1
     ORDER BY oo.created_at ASC, oo.user_account_id ASC
     LIMIT 1`,
    [organizationId],
  );
  const memberships = await identityReadQuery<{
    membership_id: string;
    user_account_id: string;
    status: string;
  }>(
    `SELECT membership_id, user_account_id, status
     FROM organization_membership
     WHERE organization_id = $1
     ORDER BY created_at DESC`,
    [organizationId],
  );
  const ceoLinks = await identityReadQuery<{
    organization_ceo_link_id: string;
    ceo_user_account_id: string;
    relationship_status: string;
  }>(
    `SELECT organization_ceo_link_id, ceo_user_account_id, relationship_status
     FROM organization_ceo_link
     WHERE organization_id = $1
     ORDER BY created_at DESC`,
    [organizationId],
  );
  const authorities = await identityReadQuery<{
    representative_authority_id: string;
    user_account_id: string;
    status: string;
    is_active_v1: boolean;
    signing_authority_status: string;
  }>(
    `SELECT representative_authority_id, user_account_id, status, is_active_v1, signing_authority_status
     FROM representative_authority
     WHERE organization_id = $1
     ORDER BY created_at DESC`,
    [organizationId],
  );
  const cases = await identityReadQuery<{
    verification_case_id: string;
    case_kind: string;
    status: string;
    party_type: string;
    updated_at: Date;
  }>(
    `SELECT verification_case_id, case_kind, status, party_type, updated_at
     FROM verification_case
     WHERE party_id = $1
     ORDER BY updated_at DESC`,
    [organizationId],
  );
  const checks = await identityReadQuery<{
    verification_case_id: string;
    check_purpose: string;
    result: string;
    recorded_at: Date;
  }>(
    `SELECT vc.verification_case_id, vc.check_purpose, vc.result, vc.recorded_at
     FROM verification_check vc
     INNER JOIN verification_case c ON c.verification_case_id = vc.verification_case_id
     WHERE c.party_id = $1
     ORDER BY vc.recorded_at DESC`,
    [organizationId],
  );

  const operatorRow = operator.rows[0];
  return {
    organizationId: row.organization_id,
    legalName: row.legal_name,
    countryOfIncorporation: row.country_of_incorporation,
    registrationNumber: row.registration_number,
    // Structured registration (TASK 13C). Legacy rows keep their free text, which is not shown
    // here and never parsed into these fields.
    registrationDataFormat: row.registration_data_format,
    companyType: row.company_type,
    companyTypeOther: row.company_type_other,
    registrationDate: row.registration_date,
    status: row.status,
    isForeign: Boolean(row.is_foreign),
    kybStatus: row.kyb_status,
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
    registeringOperator: operatorRow
      ? {
          recorded: true,
          userAccountId: operatorRow.user_account_id,
          emailMasked: maskEmail(operatorRow.email),
          accountCategory: options.includeOperatorAccount
            ? operatorRow.account_category
            : undefined,
        }
      : { recorded: false },
    memberships: memberships.rows.map((item) => ({
      membershipId: item.membership_id,
      userAccountId: item.user_account_id,
      status: item.status,
    })),
    ceoRelationships: ceoLinks.rows.map((item) => ({
      organizationCeoLinkId: item.organization_ceo_link_id,
      ceoUserAccountId: item.ceo_user_account_id,
      relationshipStatus: item.relationship_status,
    })),
    representativeAuthorities: authorities.rows.map((item) => ({
      representativeAuthorityId: item.representative_authority_id,
      userAccountId: item.user_account_id,
      status: item.status,
      isActiveV1: Boolean(item.is_active_v1),
      signingAuthorityStatus: item.signing_authority_status,
    })),
    boardMembers: {
      available: false,
      reason: "No approved durable board-member source exists",
    },
    authorizedSignatories: {
      available: false,
      reason: "No approved durable signatory source exists",
    },
    verificationCases: cases.rows.map((item) => ({
      verificationCaseId: item.verification_case_id,
      caseKind: item.case_kind,
      status: item.status,
      partyType: item.party_type,
      updatedAt: asIso(item.updated_at),
    })),
    verificationChecks: checks.rows.map((item) => ({
      verificationCaseId: item.verification_case_id,
      checkPurpose: item.check_purpose,
      result: item.result,
      recordedAt: asIso(item.recorded_at),
    })),
    verificationDecisionHistory: {
      available: false,
      reason: "Verification-decision history visibility is unresolved",
    },
    auditHistory: options.includeAuditHistory
      ? { available: true, source: "admin_panel_audit" }
      : { available: false, reason: "audit:view required" },
  };
}
