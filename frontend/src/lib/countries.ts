/**
 * ISO 3166-1 alpha-2 country codes for registration selects (D-123 amendment 2026-12-22, TASK 13C).
 * Kept identical to the identity-service list (`services/identity-service/src/validation/legal-entity.ts`).
 * Display names come from the browser's CLDR data, so no translated name list is maintained here.
 */
export const COUNTRY_CODES: readonly string[] =
  (
    "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
    "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
    "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
    "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
    "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
    "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG " +
    "UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
  ).split(" ");

export type CountryOption = { value: string; label: string };

/** Countries sorted by their name in `locale`; Iran first, as most applicants are Iranian. */
export function countryOptions(locale: string, exclude: readonly string[] = []): CountryOption[] {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const collator = new Intl.Collator(locale);
  const options = COUNTRY_CODES.filter((code) => !exclude.includes(code)).map((code) => ({
    value: code,
    label: names.of(code) ?? code,
  }));
  options.sort((a, b) => (a.value === "IR" ? -1 : b.value === "IR" ? 1 : collator.compare(a.label, b.label)));
  return options;
}

/** Iranian Commercial Code legal forms; identical to the identity-service enum. */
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
