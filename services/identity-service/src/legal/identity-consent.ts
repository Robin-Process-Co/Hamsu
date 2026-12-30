import {
  CanActivate, ConflictException, ExecutionContext, Injectable, ServiceUnavailableException, Type, mixin,
} from "@nestjs/common";
import type { Request } from "express";
import { query } from "../db";
import { LEGAL_TEXT_IN_FORCE } from "./legal-text";

export const IDENTITY_CONSENT_KINDS = ["identity_video", "passport", "company_documents"] as const;
export type IdentityConsentKind = (typeof IDENTITY_CONSENT_KINDS)[number];
export type ConsentLanguage = "fa" | "en";

type Version = {
  id: string; number: number; text_fa: string; text_en: string; checkbox_fa: string; checkbox_en: string; privacy_version: string;
};

/**
 * The newest version of kind $1 that has come into effect. It counts only while the privacy policy it names is the one in
 * force: the page shows the current policy, and an acceptance must not name another one than was shown.
 */
const IN_FORCE = `SELECT c.*, p.version_number AS privacy_number
  FROM (SELECT * FROM identity_consent_version WHERE kind = $1::text AND effective_at <= NOW() ORDER BY version_number DESC LIMIT 1) c
  JOIN (${LEGAL_TEXT_IN_FORCE}) p ON p.legal_text_version_id = c.privacy_version_id`;

async function versionInForce(kind: IdentityConsentKind): Promise<Version | null> {
  const { rows } = await query<Version>(
    `SELECT identity_consent_version_id AS id, version_number AS number, text_fa, text_en, checkbox_fa, checkbox_en, privacy_number::text AS privacy_version
     FROM (${IN_FORCE}) v`, [kind]);
  return rows[0] ?? null;
}

async function acceptedAt(userAccountId: string, versionId: string): Promise<string | null> {
  const { rows } = await query<{ accepted_at: Date }>(
    `SELECT accepted_at FROM identity_consent_acceptance WHERE user_account_id = $1 AND identity_consent_version_id = $2`, [userAccountId, versionId]);
  return rows[0]?.accepted_at.toISOString() ?? null;
}

/** Refuses unless this account accepted the version in force. Without a published version nothing is taken. */
export async function requireIdentityConsent(userAccountId: string, kind: IdentityConsentKind): Promise<void> {
  const version = await versionInForce(kind);
  if (!version) {
    throw new ServiceUnavailableException({ code: "CONSENT_NOT_AVAILABLE", message: "This step is not open yet: its consent text is not published" });
  }
  if (!(await acceptedAt(userAccountId, version.id))) {
    throw new ConflictException({ code: "CONSENT_REQUIRED", message: "Read and accept the consent text of this step first" });
  }
}

@Injectable()
export class IdentityConsentService {
  async current(userAccountId: string, kind: IdentityConsentKind) {
    const version = await versionInForce(kind);
    if (!version) return { kind, version: null, acceptedAt: null };
    return {
      kind,
      version: {
        id: version.id, number: version.number, textFa: version.text_fa, textEn: version.text_en,
        checkboxFa: version.checkbox_fa, checkboxEn: version.checkbox_en, privacyPolicy: { version: version.privacy_version },
      },
      acceptedAt: await acceptedAt(userAccountId, version.id),
    };
  }

  /** Records what was shown; the hash is taken from the published text and not from the page. A repetition keeps the first record. */
  async accept(userAccountId: string, input: { kind: IdentityConsentKind; versionId: string; language: ConsentLanguage }) {
    await query(
      `INSERT INTO identity_consent_acceptance (user_account_id, identity_consent_version_id, privacy_version_id, language, shown_sha256)
       SELECT $2::uuid, identity_consent_version_id, privacy_version_id, $4::text, CASE $4::text WHEN 'fa' THEN shown_fa_sha256 ELSE shown_en_sha256 END
       FROM (${IN_FORCE}) v WHERE identity_consent_version_id = $3
       ON CONFLICT (user_account_id, identity_consent_version_id) DO NOTHING`,
      [input.kind, userAccountId, input.versionId, input.language]);
    const version = await versionInForce(input.kind);
    const at = version?.id === input.versionId.toLowerCase() ? await acceptedAt(userAccountId, version.id) : null;
    if (!at) throw new ConflictException({ code: "CONSENT_VERSION_CHANGED", message: "The consent text has changed. Read the current text." });
    return { kind: input.kind, acceptedAt: at };
  }

  /** What this account accepted, word for word, newest first. */
  async accepted(userAccountId: string) {
    const { rows } = await query<{ kind: IdentityConsentKind; number: number; language: ConsentLanguage; accepted_at: Date; text: string; checkbox: string; privacy_version: string }>(
      `SELECT c.kind, c.version_number AS number, a.language, a.accepted_at, p.version_number::text AS privacy_version,
         CASE a.language WHEN 'fa' THEN c.text_fa ELSE c.text_en END AS text,
         CASE a.language WHEN 'fa' THEN c.checkbox_fa ELSE c.checkbox_en END AS checkbox
       FROM identity_consent_acceptance a JOIN identity_consent_version c USING (identity_consent_version_id)
       JOIN legal_text_version p ON p.legal_text_version_id = a.privacy_version_id
       WHERE a.user_account_id = $1 ORDER BY a.accepted_at DESC, c.kind`, [userAccountId]);
    return {
      accepted: rows.map(({ accepted_at, privacy_version, ...row }) => ({
        ...row, acceptedAt: accepted_at.toISOString(), privacyPolicy: { version: privacy_version },
      })),
    };
  }

  require(userAccountId: string, kind: IdentityConsentKind): Promise<void> {
    return requireIdentityConsent(userAccountId, kind);
  }
}

/** After `SignedInUploadGuard`, before the file is read. `kind` may depend on the route's parameters. */
export function IdentityConsentGuard(kind: IdentityConsentKind | ((params: Request["params"]) => IdentityConsentKind)): Type<CanActivate> {
  @Injectable()
  class ConsentGuard implements CanActivate {
    constructor(private readonly consents: IdentityConsentService) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
      const request = context.switchToHttp().getRequest<Request & { uploadingAccountId?: string }>();
      if (!request.uploadingAccountId) throw new Error("the account of the upload was not checked");
      await this.consents.require(request.uploadingAccountId, typeof kind === "function" ? kind(request.params) : kind);
      return true;
    }
  }
  return mixin(ConsentGuard);
}
