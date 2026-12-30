/**
 * The legal texts of the public site (Docs/user-registration-authentication.md §2.5). A text is entered here only after
 * the owner has approved it in both languages. While it is `null`, its page answers 404 and no link points to it.
 * A changed text gets a new version: the version is recorded with every acceptance.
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

export const LEGAL_DOCUMENTS: LegalDocuments = { privacy: null, terms: null };

export function publishedDocuments(documents: LegalDocuments = LEGAL_DOCUMENTS): LegalKind[] {
  return (["terms", "privacy"] as const).filter((kind) => documents[kind] !== null);
}

/** What an acceptance names: only versions that can be read. */
export function acceptedVersions(documents: LegalDocuments = LEGAL_DOCUMENTS): { termsVersion?: string; privacyVersion?: string } {
  return {
    ...(documents.terms ? { termsVersion: documents.terms.version } : {}),
    ...(documents.privacy ? { privacyVersion: documents.privacy.version } : {}),
  };
}
