import { query } from "./admin-db";
import {
  FINNOTECH_SERVICE_KEYS,
  FINNOTECH_SERVICE_SCOPES,
  type FinnotechPublicSettings,
  type FinnotechServiceKey,
  type ReadinessFlag,
  finnotechContractPending,
} from "./finnotech-settings";
import { identityReadQuery } from "./identity-read-db";

/**
 * Finnotech readiness states (D-139 / D-140), kept separate:
 * configured (values saved), authenticated (token issued for the current credential version),
 * entitled, enabled (owner toggle), operational (identity's latest real call for that operation
 * was not a technical failure). Token issuance alone never proves entitlement: "yes" requires a
 * provider-served call for the operation; "no" means the token response omitted the scope.
 * Nothing here calls Finnotech; checks are recorded by the token-check endpoint.
 */

/** identity `verification_check.provider_operation` values per service. */
const IDENTITY_OPERATIONS: Record<FinnotechServiceKey, string | null> = {
  shahkar: "shahkar_verify",
  smsOtp: "finnotext_otp",
  visualKyc: "compare_live_video_with_national_card",
  companyInfo: "kyb_company_info",
  boardMembers: "kyb_board_members",
  authorizedSignatories: "kyb_authorized_signatories",
  membershipMatch: "kyb_match_legal_id_with_members",
  // Prepared adapters with no applicant journey: no operational evidence can exist.
  identificationInquiry: null,
  ocr: null,
  // Contracted evidence adapters not yet called by an applicant journey, and pending contracts.
  deathStatusInquiry: null,
  foreignerIdInquiry: null,
  smsShahkar: null,
  chaparMessaging: null,
};

/** Persian, actionable text for each recorded check failure. */
export const FINNOTECH_CHECK_MESSAGES: Record<string, string> = {
  FINNOTECH_TOKEN_REJECTED:
    "فین‌تک شناسه کلاینت، رمز کلاینت یا کد ملی فراخواننده را نپذیرفت. مقادیر صادرشده در پنل فین‌تک را دوباره وارد و ذخیره کنید.",
  FINNOTECH_TOKEN_HTTP_FAILED:
    "سرور فین‌تک خطا برگرداند. چند دقیقه بعد دوباره بررسی کنید؛ اگر ادامه داشت با پشتیبانی فین‌تک تماس بگیرید.",
  FINNOTECH_TOKEN_MALFORMED:
    "پاسخ فین‌تک قالب مستند را نداشت. محیط انتخاب‌شده (آزمایشی/عملیاتی) را با نوع اعتبارنامه تطبیق دهید.",
  FINNOTECH_TOKEN_NETWORK:
    "اتصال به فین‌تک برقرار نشد یا مهلت آن تمام شد. دسترسی شبکهٔ سرور به میزبان فین‌تک را بررسی کنید.",
  FINNOTECH_TOKEN_STALE: "تنظیمات هنگام بررسی تغییر کرد. دوباره بررسی کنید.",
  CONTRACT_PENDING:
    "این سرویس تا تأیید کتبی فین‌تک دربارهٔ معنای legalId غیرفعال می‌ماند و فراخوانی نمی‌شود.",
  SCOPE_NOT_GRANTED:
    "توکن صادر شد ولی این اسکوپ در آن نیست. فعال‌سازی این سرویس را از فین‌تک در قرارداد خود درخواست کنید.",
};

export function finnotechCheckMessage(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return FINNOTECH_CHECK_MESSAGES[reason] ?? FINNOTECH_CHECK_MESSAGES.FINNOTECH_TOKEN_REJECTED;
}

/** Stores the latest check for this scope and credential version. Outcomes only. */
export async function recordFinnotechServiceCheck(input: {
  scope: string;
  credentialVersion: number;
  environment: "sandbox" | "production";
  credentialCheck: "succeeded" | "failed";
  scopeEntitled: boolean | "unknown";
  reason: string | null;
  checkedBy: string;
}): Promise<void> {
  const entitled = input.scopeEntitled === true ? "yes" : input.scopeEntitled === false ? "no" : "unknown";
  await query(
    `INSERT INTO admin_finnotech_service_check (
       scope, credential_version, environment, credential_check, scope_entitled, reason, checked_at, checked_by
     ) VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7)
     ON CONFLICT (scope, credential_version, environment) DO UPDATE SET
       credential_check = EXCLUDED.credential_check,
       scope_entitled = EXCLUDED.scope_entitled,
       reason = EXCLUDED.reason,
       checked_at = EXCLUDED.checked_at,
       checked_by = EXCLUDED.checked_by`,
    [input.scope, input.credentialVersion, input.environment, input.credentialCheck, entitled, input.reason, input.checkedBy],
  );
}

export type FinnotechServiceReadiness = {
  lastCheckedAt: string | null;
  message: string | null;
  operationalAt: string | null;
};

/**
 * Adds recorded readiness to the public view. Checks recorded for an older credential
 * version or another environment do not count. A read failure leaves states "unknown".
 */
export async function withFinnotechReadiness(
  view: FinnotechPublicSettings,
): Promise<FinnotechPublicSettings & { readiness: Record<FinnotechServiceKey, FinnotechServiceReadiness> }> {
  const readiness = {} as Record<FinnotechServiceKey, FinnotechServiceReadiness>;
  for (const key of FINNOTECH_SERVICE_KEYS) readiness[key] = { lastCheckedAt: null, message: null, operationalAt: null };
  if (!view.configured || !view.environment) return { ...view, readiness };

  let checks: Map<string, { credential_check: string; scope_entitled: string; reason: string | null; checked_at: Date }> =
    new Map();
  try {
    const rows = await query<{
      scope: string;
      credential_check: string;
      scope_entitled: string;
      reason: string | null;
      checked_at: Date;
    }>(
      `SELECT scope, credential_check, scope_entitled, reason, checked_at
       FROM admin_finnotech_service_check
       WHERE credential_version = $1 AND environment = $2`,
      [view.credentialVersion, view.environment],
    );
    checks = new Map(rows.rows.map((r) => [r.scope, r]));
  } catch {
    // Readiness stays unknown; settings remain usable.
  }

  let operational = new Map<string, { result: string; recorded_at: Date }>();
  const operations = FINNOTECH_SERVICE_KEYS.map((k) => IDENTITY_OPERATIONS[k]).filter((x): x is string => Boolean(x));
  try {
    const rows = await identityReadQuery<{ provider_operation: string; result: string; recorded_at: Date }>(
      `SELECT DISTINCT ON (provider_operation) provider_operation, result, recorded_at
       FROM verification_check
       WHERE provider_operation = ANY($1::text[])
       ORDER BY provider_operation, recorded_at DESC`,
      [operations],
    );
    operational = new Map(rows.rows.map((r) => [r.provider_operation, r]));
  } catch {
    // Identity read model unavailable: operational stays unknown.
  }

  const serviceStatus = { ...view.serviceStatus };
  let anyAuthenticated = false;
  let anyFailed = false;
  for (const key of FINNOTECH_SERVICE_KEYS) {
    const check = checks.get(FINNOTECH_SERVICE_SCOPES[key]);
    const op = IDENTITY_OPERATIONS[key] ? operational.get(IDENTITY_OPERATIONS[key]!) : undefined;
    const credentialCheck: ReadinessFlag = !check ? "unknown" : check.credential_check === "succeeded" ? "yes" : "no";
    const operationalVerification: ReadinessFlag = !op ? "unknown" : op.result === "technical_failure" ? "no" : "yes";
    const contractEntitlement: ReadinessFlag =
      check?.credential_check === "succeeded" && check.scope_entitled === "no"
        ? "no"
        : operationalVerification === "yes"
          ? "yes"
          : "unknown";
    if (credentialCheck === "yes") anyAuthenticated = true;
    if (credentialCheck === "no") anyFailed = true;
    serviceStatus[key] = {
      ...serviceStatus[key],
      credentialCheck,
      contractEntitlement,
      operationalVerification,
    };
    readiness[key] = {
      lastCheckedAt: check ? new Date(check.checked_at).toISOString() : null,
      message: finnotechContractPending(key)
        ? FINNOTECH_CHECK_MESSAGES.CONTRACT_PENDING
        : check?.credential_check === "failed"
          ? finnotechCheckMessage(check.reason)
          : contractEntitlement === "no"
            ? FINNOTECH_CHECK_MESSAGES.SCOPE_NOT_GRANTED
            : null,
      operationalAt: op ? new Date(op.recorded_at).toISOString() : null,
    };
  }
  const enabledKeys = FINNOTECH_SERVICE_KEYS.filter((k) => view.services[k]);
  const all = (pick: (k: FinnotechServiceKey) => ReadinessFlag): ReadinessFlag => {
    if (enabledKeys.length === 0) return "unknown";
    const values = enabledKeys.map(pick);
    if (values.some((v) => v === "no")) return "no";
    return values.every((v) => v === "yes") ? "yes" : "unknown";
  };
  return {
    ...view,
    serviceStatus,
    readiness,
    credentialCheck: anyFailed && !anyAuthenticated ? "no" : anyAuthenticated ? "yes" : "unknown",
    entitled: all((k) => serviceStatus[k].contractEntitlement),
    operational: all((k) => serviceStatus[k].operationalVerification),
  };
}
