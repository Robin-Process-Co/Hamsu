/**
 * What makes two catalog products the same product (Decision D-234, TD-024): the same category,
 * grade and standard reference, and the same name in either language, compared after
 * normalizing Unicode form, Arabic and Persian letter variants, digits and case, and with all
 * white space and zero-width joiners removed.
 * The same name with another grade or standard reference is a different product.
 */

const LETTER_VARIANTS: Record<string, string> = {
  "\u064A": "\u06CC", // Arabic yeh → Persian yeh
  "\u0649": "\u06CC", // alef maksura → Persian yeh
  "\u0643": "\u06A9", // Arabic kaf → Persian kaf
  "\u0629": "\u0647", // teh marbuta → heh
  "\u06C0": "\u0647", // heh with yeh above → heh
  "\u0623": "\u0627", "\u0625": "\u0627", "\u0622": "\u0627", "\u0671": "\u0627", // alef forms → alef
  "\u0624": "\u0648", // waw with hamza → waw
};
// Tatweel, Arabic diacritics, zero-width joiners and marks: they change how a word looks, not which word it is.
const IGNORED = /[\u0640\u064B-\u065F\u0670\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
const DIGIT_ZERO = { persian: 0x06f0, arabic: 0x0660 };

/** The compared form of one text field; an absent or blank value is the empty string. */
export function identityKey(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return value
    .normalize("NFKC")
    .replace(IGNORED, "")
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - DIGIT_ZERO.persian))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - DIGIT_ZERO.arabic))
    .replace(/[\u064A\u0649\u0643\u0629\u06C0\u0623\u0625\u0622\u0671\u0624]/g, (c) => LETTER_VARIANTS[c])
    // All white space goes, not only repeated: "SN 150" and "SN150", or a name written with a space,
    // with a zero-width non-joiner or joined, are one product (TD-024 as refined). Stored text stays as typed.
    .replace(/\s+/g, "")
    .toLocaleLowerCase("en-US");
}

export type ProductIdentity = { nameFa: string; nameEn: string; grade: string | null; standardReference: string | null };

/** Within one category: the same grade and standard reference, and the same Persian or the same English name. */
export function sameProduct(a: ProductIdentity, b: ProductIdentity): boolean {
  return identityKey(a.grade) === identityKey(b.grade)
    && identityKey(a.standardReference) === identityKey(b.standardReference)
    && (identityKey(a.nameFa) === identityKey(b.nameFa) || identityKey(a.nameEn) === identityKey(b.nameEn));
}
