import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import type {
  CompanyInfoRequest,
  CompanyInfoResult,
  FinnotechMode,
  OwnershipMatchRequest,
  OwnershipMatchResult,
  VisualKycSubmitRequest,
  VisualKycSubmitResult,
} from "./finnotech.types";

const VIDEO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Finnotech adapter. Default development path is synthetic mock.
 * Live credentials without enablement stay fail-closed (`live_unavailable`).
 * Never logs national IDs, video bytes, or biometric payloads.
 */
@Injectable()
export class FinnotechClient {
  resolveMode(): FinnotechMode {
    const explicit = (process.env.FINNOTECH_MODE || "").trim().toLowerCase();
    if (explicit === "mock") return "mock";
    if (explicit === "live") {
      // Live wire-up remains OPEN for contractual enablement; refuse silent live calls.
      if (
        process.env.FINNOTECH_CLIENT_ID &&
        process.env.FINNOTECH_CLIENT_SECRET &&
        process.env.FINNOTECH_LIVE_ENABLED === "true"
      ) {
        // Live HTTP client is not implemented until scopes are confirmed.
        return "live_unavailable";
      }
      return "live_unavailable";
    }
    // Prefer mock when fixtures are enabled or credentials absent.
    if (process.env.HAMSU_KYC_DEV_FIXTURES === "1") return "mock";
    if (!process.env.FINNOTECH_CLIENT_ID || !process.env.FINNOTECH_CLIENT_SECRET) {
      return "mock";
    }
    return "live_unavailable";
  }

  /**
   * D-120: Visual KYC unavailable ~23:00–07:00 (provider business docs).
   * Timezone: Asia/Tehran when available; override with FINNOTECH_VISUAL_TZ.
   */
  isVisualKycWindowUnavailable(now: Date = new Date()): boolean {
    // Explicit unavailability wins for isolated tests (D-120).
    if (process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE === "1") return true;
    if (process.env.HAMSU_KYC_FORCE_VISUAL_AVAILABLE === "1") return false;
    const tz = process.env.FINNOTECH_VISUAL_TZ || "Asia/Tehran";
    try {
      const hourStr = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "numeric",
        hour12: false,
      }).format(now);
      const hour = Number(hourStr);
      if (!Number.isFinite(hour)) return false;
      return hour >= 23 || hour < 7;
    } catch {
      return false;
    }
  }

  async ownershipMatch(input: OwnershipMatchRequest): Promise<OwnershipMatchResult> {
    const mode = this.resolveMode();
    const trackingId = `ft-own-${randomUUID().slice(0, 12)}`;
    if (mode === "live_unavailable") {
      return {
        outcome: "technical_failure",
        trackingId,
        mode,
        reason: "FINNOTECH_LIVE_UNAVAILABLE",
      };
    }
    // Synthetic fixture: mismatched when national ID ends with '9'; else matched.
    const last = input.nationalId.replace(/\D/g, "").slice(-1);
    if (last === "9") {
      return { outcome: "mismatched", trackingId, mode };
    }
    if (last === "8") {
      return { outcome: "indeterminate", trackingId, mode };
    }
    return { outcome: "matched", trackingId, mode };
  }

  async submitVisualKyc(input: VisualKycSubmitRequest): Promise<VisualKycSubmitResult> {
    const mode = this.resolveMode();
    const trackingId = `ft-vis-${randomUUID().slice(0, 12)}`;
    if (this.isVisualKycWindowUnavailable()) {
      return {
        outcome: "temporarily_unavailable",
        trackingId,
        mode,
        reason: "d120_window",
      };
    }
    if (mode === "live_unavailable") {
      return {
        outcome: "technical_failure",
        trackingId,
        mode,
        reason: "FINNOTECH_LIVE_UNAVAILABLE",
      };
    }
    if (input.videoBytes.length === 0) {
      return {
        outcome: "technical_failure",
        trackingId,
        mode,
        reason: "VIDEO_REQUIRED",
      };
    }
    if (input.videoBytes.length > VIDEO_MAX_BYTES) {
      return {
        outcome: "technical_failure",
        trackingId,
        mode,
        reason: "VIDEO_TOO_LARGE",
      };
    }
    // Mock scores only — D-119 forbids auto approve/reject from these values.
    const digest = createHash("sha256").update(input.videoBytes).digest("hex").slice(0, 8);
    const faceMatchPercent = 50 + (parseInt(digest.slice(0, 2), 16) % 50);
    return {
      outcome: "provider_accepted",
      trackingId,
      mode,
      faceMatchPercent,
      livenessIndicated: true,
    };
  }

  async companyInfo(input: CompanyInfoRequest): Promise<CompanyInfoResult> {
    const mode = this.resolveMode();
    const trackingId = `ft-kyb-${randomUUID().slice(0, 12)}`;
    if (mode === "live_unavailable") {
      return {
        outcome: "technical_failure",
        trackingId,
        mode,
        reason: "FINNOTECH_LIVE_UNAVAILABLE",
      };
    }
    const hint = input.companyRegistrationInfo.trim().slice(0, 64) || null;
    return {
      outcome: "evidence_recorded",
      trackingId,
      mode,
      evidenceSummary: { legalNameHint: hint, registrationHint: hint },
    };
  }
}

export { VIDEO_MAX_BYTES };
