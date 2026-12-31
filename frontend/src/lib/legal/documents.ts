/**
 * The legal texts of the public site (Docs/user-registration-authentication.md §2.5). identity-service holds them. One
 * counts as published only when both are, because an acceptance names both.
 */
export type LegalKind = "privacy" | "terms";
export type LegalSection = { title: string; paragraphs: readonly string[] };
export type LegalDocument = {
  version: string;
  /** ISO date of the first day this version applies. */
  validFrom: string;
  sections: Readonly<Record<"fa" | "en", readonly LegalSection[]>>;
};
export type LegalDocuments = Readonly<Record<LegalKind, LegalDocument | null>>;

export const NO_LEGAL_DOCUMENTS: LegalDocuments = { privacy: null, terms: null };

export function publishedDocuments(documents: LegalDocuments): LegalKind[] {
  return documents.terms && documents.privacy ? ["terms", "privacy"] : [];
}

/** What an acceptance names: only versions that can be read. */
export function acceptedVersions(documents: LegalDocuments): { termsVersion?: string; privacyVersion?: string } {
  return documents.terms && documents.privacy
    ? { termsVersion: documents.terms.version, privacyVersion: documents.privacy.version }
    : {};
}
