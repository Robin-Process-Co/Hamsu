import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { logInfo } from "@hamsu/shared";
import { query, queryOn } from "../db";
import { OtpChallengeService, UNDERTAKING_PURPOSE, type OtpSendOutcome } from "../otp/otp-challenge.service";
import { ParticipationContextService } from "../participation/participation-context.service";
import { sendUndertakingCode, undertakingCodeSmsReady } from "../sms/access-code-sms";

export type UndertakingLanguage = "fa" | "en";

/**
 * Sends one code to a verified mobile number. `messageKey` is new for every code. Must not log the
 * number or the code.
 */
export type UndertakingCodeSender = (input: { messageKey: string; mobileE164: string; code: string }) => Promise<OtpSendOutcome>;

/**
 * Without a sender of its own nothing can be sent and nothing can be accepted: the access-code message
 * must not stand in for it (D-198 item 3). The real one is closed until its switch is on; a test sets another.
 */
let codeSender: UndertakingCodeSender | null = null;
export function setUndertakingCodeSender(sender: UndertakingCodeSender | null): void {
  codeSender = sender;
}

type Version = {
  undertaking_version_id: string; version_number: number; effective_at: Date;
  text_fa: string; text_en: string; text_fa_sha256: string; text_en_sha256: string;
};
type Acceptance = { undertaking_acceptance_request_id: string; accepted_at: Date };
/** Who accepts, for whom, and with which number. */
type Signer = { partyId: string; authorityId: string | null; mobileE164: string };

const versionChanged = () => new ConflictException({
  code: "UNDERTAKING_VERSION_CHANGED", message: "This is not the undertaking in force. Read the current text first.",
});
const signerChanged = () => new ConflictException({
  code: "UNDERTAKING_SIGNER_CHANGED", message: "The account, its authority or its mobile number changed. Start again.",
});
const invalid = () => new BadRequestException({ code: "VALIDATION", message: "Acceptance request invalid" });

/**
 * The standing platform-fee undertaking (D-282): accepted once by the verified party, with a code of
 * its own to the verified mobile number (D-198). A company is bound itself; its one authorized
 * representative acts for it (D-201). Accepting opens no participation.
 */
@Injectable()
export class UndertakingService {
  constructor(
    private readonly otp: OtpChallengeService,
    private readonly contexts: ParticipationContextService,
  ) {}

  async current(userAccountId: string) {
    const [version, context] = await Promise.all([versionInForce(query), this.contexts.forAccount(userAccountId)]);
    const accepted = version && context.partyId ? await acceptanceOf(query, context.partyId, version.undertaking_version_id) : null;
    return {
      undertaking: version && {
        versionId: version.undertaking_version_id,
        versionNumber: version.version_number,
        effectiveAt: version.effective_at.toISOString(),
        text: { fa: version.text_fa, en: version.text_en },
      },
      acceptedAt: accepted?.accepted_at.toISOString() ?? null,
    };
  }

  /** The person has read this version in this language and accepts it: sends the code that confirms it. */
  async start(userAccountId: string, input: { versionId: string; language: UndertakingLanguage }) {
    const version = await versionInForce(query);
    if (version?.undertaking_version_id !== input.versionId.toLowerCase()) throw versionChanged();
    const signer = await this.signer(query, userAccountId);
    const standing = await acceptanceOf(query, signer.partyId, version.undertaking_version_id);
    if (standing) return { alreadyAccepted: true as const, acceptedAt: standing.accepted_at.toISOString() };

    const send = codeSender ?? (undertakingCodeSmsReady() ? sendUndertakingCode : null);
    if (!send) {
      throw new ServiceUnavailableException({ code: "SMS_NOT_AVAILABLE", message: "The confirmation code cannot be sent at the moment." });
    }
    const issued = await this.otp.issueThroughSender(
      { purpose: UNDERTAKING_PURPOSE, userAccountId, deliveryAddress: "" },
      (code, messageKey) => send({ messageKey, mobileE164: signer.mobileE164, code }),
    );
    if (issued.outcome === "refused" || issued.outcome === "unavailable") {
      throw new ServiceUnavailableException({ code: "SMS_NOT_SENT", message: "The confirmation code could not be sent. Try again later." });
    }
    const { rows } = await query<{ id: string }>(
      `INSERT INTO undertaking_acceptance_request
         (undertaking_version_id, trading_party_id, user_account_id, representative_authority_id, language, text_sha256, mobile_e164, challenge_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING undertaking_acceptance_request_id AS id`,
      [
        version.undertaking_version_id, signer.partyId, userAccountId, signer.authorityId, input.language,
        input.language === "fa" ? version.text_fa_sha256 : version.text_en_sha256, signer.mobileE164, issued.challengeId,
      ],
    );
    return {
      alreadyAccepted: false as const,
      /** `unknown`: the message may or may not have been sent; the code is valid if it arrived. */
      sendOutcome: issued.outcome,
      requestId: rows[0].id,
      expiresAt: issued.expiresAt,
      resendAvailableAt: issued.resendAvailableAt,
    };
  }

  /**
   * The code uses itself up and the evidence is written in one transaction. Everything the request
   * fixed must still hold then: an unfinished request of a replaced representative is void (TD-012).
   */
  async complete(userAccountId: string, input: { requestId: string; code: string }) {
    const { rows } = await query<{
      undertaking_acceptance_request_id: string; undertaking_version_id: string; trading_party_id: string;
      representative_authority_id: string | null; mobile_e164: string; challenge_id: string;
    }>(
      `SELECT undertaking_acceptance_request_id, undertaking_version_id, trading_party_id, representative_authority_id, mobile_e164, challenge_id
       FROM undertaking_acceptance_request WHERE undertaking_acceptance_request_id = $1 AND user_account_id = $2`,
      [input.requestId, userAccountId],
    );
    const request = rows[0];
    if (!request) throw invalid();
    const standing = await acceptanceOf(query, request.trading_party_id, request.undertaking_version_id);
    // A repeated answer, for example after a lost response, shows the first result.
    if (standing?.undertaking_acceptance_request_id === request.undertaking_acceptance_request_id) {
      return { acceptedAt: standing.accepted_at.toISOString() };
    }

    let acceptedAt = "";
    await this.otp.verifyOpenChallenge({
      challengeId: request.challenge_id,
      expectedPurpose: UNDERTAKING_PURPOSE,
      code: input.code,
      inSameTransaction: async (client) => {
        await holdSigner(client, userAccountId);
        const on = queryOn(client);
        const signer = await this.signer(on, userAccountId);
        if (signer.partyId !== request.trading_party_id || signer.authorityId !== request.representative_authority_id
          || signer.mobileE164 !== request.mobile_e164) throw signerChanged();
        if ((await versionInForce(on))?.undertaking_version_id !== request.undertaking_version_id) throw versionChanged();
        // Another account of the same party may have finished first; that acceptance stands.
        await on(
          `INSERT INTO undertaking_acceptance (undertaking_acceptance_request_id, undertaking_version_id, trading_party_id)
           VALUES ($1,$2,$3) ON CONFLICT (trading_party_id, undertaking_version_id) DO NOTHING`,
          [request.undertaking_acceptance_request_id, request.undertaking_version_id, request.trading_party_id],
        );
        const stored = await acceptanceOf(on, request.trading_party_id, request.undertaking_version_id);
        if (!stored) throw new Error("the acceptance was not stored");
        acceptedAt = stored.accepted_at.toISOString();
      },
    });
    logInfo("identity-service", "undertaking_accepted", {
      requestId: request.undertaking_acceptance_request_id, versionId: request.undertaking_version_id,
    });
    return { acceptedAt };
  }

  private async signer(on: typeof query, userAccountId: string): Promise<Signer> {
    const context = await this.contexts.forAccount(userAccountId, on);
    if (!context.verified || !context.partyId) {
      // The first reason is the account's own; the ones that close participation for everyone follow it.
      throw new ForbiddenException({ code: context.organizer.reasons[0], message: "Only a verified party can accept the undertaking" });
    }
    const mobile = await on<{ e164_number: string }>(
      `SELECT e164_number FROM mobile_contact
       WHERE user_account_id = $1 AND is_primary AND access_verified_at IS NOT NULL ORDER BY recorded_at DESC LIMIT 1`,
      [userAccountId],
    );
    if (!mobile.rows[0]) {
      throw new ForbiddenException({ code: "MOBILE_NOT_VERIFIED", message: "The mobile number of this account is not verified" });
    }
    const authority = context.organizationId === null ? null : await on<{ id: string }>(
      `SELECT representative_authority_id AS id FROM representative_authority
       WHERE organization_id = $1 AND user_account_id = $2 AND is_active_v1`,
      [context.organizationId, userAccountId],
    );
    return { partyId: context.partyId, authorityId: authority?.rows[0]?.id ?? null, mobileE164: mobile.rows[0].e164_number };
  }
}

/** Keeps the account, its authority, membership and number as they are until the evidence is written. */
async function holdSigner(client: PoolClient, userAccountId: string): Promise<void> {
  for (const table of ["user_account", "organization_membership", "representative_authority", "mobile_contact"]) {
    await client.query(`SELECT 1 FROM ${table} WHERE user_account_id = $1 FOR SHARE`, [userAccountId]);
  }
}

/** The newest version whose effective date has come. An older acceptance does not count for it (OD-082 is open). */
async function versionInForce(on: typeof query): Promise<Version | null> {
  const { rows } = await on<Version>(
    `SELECT undertaking_version_id, version_number, effective_at, text_fa, text_en, text_fa_sha256, text_en_sha256
     FROM undertaking_version WHERE kind = 'platform_fee' AND effective_at <= NOW() ORDER BY version_number DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}

async function acceptanceOf(on: typeof query, partyId: string, versionId: string): Promise<Acceptance | null> {
  const { rows } = await on<Acceptance>(
    `SELECT undertaking_acceptance_request_id, accepted_at FROM undertaking_acceptance
     WHERE trading_party_id = $1 AND undertaking_version_id = $2`,
    [partyId, versionId],
  );
  return rows[0] ?? null;
}
