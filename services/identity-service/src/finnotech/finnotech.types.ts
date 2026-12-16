/**
 * Provider-side Finnotech operation shapes for KYC/KYB.
 * Not Hamsu product OpenAPI paths (user-registration-authentication.md §8.1).
 */

export type FinnotechMode = "mock" | "live_unavailable";

export type OwnershipMatchRequest = {
  nationalId: string;
  mobileE164: string;
};

export type OwnershipMatchResult =
  | { outcome: "matched"; trackingId: string; mode: FinnotechMode }
  | { outcome: "mismatched"; trackingId: string; mode: FinnotechMode }
  | { outcome: "indeterminate"; trackingId: string; mode: FinnotechMode }
  | { outcome: "technical_failure"; trackingId: string; mode: FinnotechMode; reason: string };

export type VisualKycSubmitRequest = {
  nationalId: string;
  birthDate: string;
  nationalCardSerial: string;
  /** Raw video bytes; max 5 MB (D-118). Never logged. */
  videoBytes: Buffer;
  contentType: string;
};

export type VisualKycSubmitResult =
  | {
      outcome: "provider_accepted";
      trackingId: string;
      mode: FinnotechMode;
      /** Scores retained for human review only (D-119) — never used for auto decide. */
      faceMatchPercent: number | null;
      livenessIndicated: boolean | null;
    }
  | {
      outcome: "temporarily_unavailable";
      trackingId: string;
      mode: FinnotechMode;
      reason: "d120_window" | "provider_outage";
    }
  | {
      outcome: "technical_failure";
      trackingId: string;
      mode: FinnotechMode;
      reason: string;
    };

export type CompanyInfoRequest = {
  companyRegistrationInfo: string;
};

export type CompanyInfoResult =
  | {
      outcome: "evidence_recorded";
      trackingId: string;
      mode: FinnotechMode;
      /** Evidence only — not CEO identity or signing authority (§11.2). */
      evidenceSummary: { legalNameHint: string | null; registrationHint: string | null };
    }
  | {
      outcome: "technical_failure";
      trackingId: string;
      mode: FinnotechMode;
      reason: string;
    };
