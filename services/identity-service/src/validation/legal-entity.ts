import { toLatinDigits } from "./iran";

/**
 * Structured legal-entity registration vocabulary (D-123 amendment 2026-12-22, TASK 13C).
 *
 * Country codes are ISO 3166-1 alpha-2. Company types are the legal forms of the Iranian
 * Commercial Code plus `other` with a short description for every other jurisdiction. No
 * jurisdiction-specific mandatory rule is encoded here; those stay OPEN for owner decision.
 */

/** ISO 3166-1 alpha-2 officially assigned codes. Kept identical to the PWA copy (`frontend/src/lib/countries.ts`). */
export const COUNTRY_CODES: ReadonlySet<string> = new Set(
  (
    "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
    "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
    "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
    "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
    "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
    "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG " +
    "UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
  ).split(" "),
);

/** Iranian Commercial Code legal forms; `other` covers every other form and jurisdiction. */
export const COMPANY_TYPES = [
  "private_joint_stock",
  "public_joint_stock",
  "limited_liability",
  "general_partnership",
  "mixed_non_joint_stock",
  "mixed_joint_stock",
  "proportional_liability",
  "cooperative",
  "other",
] as const;
export type CompanyType = (typeof COMPANY_TYPES)[number];

/** Shared digit normalization (`./iran`); re-exported for the legal-entity callers. */
export { toLatinDigits };

/** Registration numbers: letters, digits and the separators used on registry certificates. */
export const REGISTRATION_NUMBER_PATTERN = /^[0-9A-Za-z][0-9A-Za-z/\-. ]{0,49}$/;

/** `YYYY-MM-DD`, a real calendar date from 1800 on. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  return date.getUTCFullYear() >= 1800;
}

/** `YYYY-MM-DD`, a real calendar date, not after `today` (UTC). */
export function isPastIsoDate(value: unknown, today: Date = new Date()): boolean {
  return isIsoDate(value) && Date.parse(`${value}T00:00:00.000Z`) <= Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
}
