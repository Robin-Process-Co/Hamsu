import type { StatusTone } from "../components/ui/Status";
import { COUNTRY_CODES } from "./countries";
import { countryName } from "./parties-view";
import { toLatinDigits } from "./support-policy-form";

/**
 * The evidence policy for foreign persons and companies (Decisions D-318, D-356): types, words and the checks before a
 * version is sent. identity-service checks every rule again and decides who may approve which version.
 */
export const EVIDENCE_API = "/api/identity/evidence-policies";
export const EVIDENCE_PAGE = "/identity/evidence-policies";
export const EVIDENCE_WORDS = { forbidden: "مجوز دیدن این بخش برای حساب شما ثبت نشده است.", missing: "این نسخه پیدا نشد." };
export const EVIDENCE_KEYS: readonly string[] = ["kyc:evidence_policy:prepare", "kyc:evidence_policy:approve"];
export const NOTE_LIMIT = 1000;
export const REFERENCE_LIMIT = 300;
export const END_REASON_LIMIT = 2000;
export const MAX_RULES = 500;
const MAX_LENGTH = 64;

export type PartyType = "natural_person" | "legal_entity";
export type Scheme = "passport" | "national_identity_document" | "residence_identifier" | "company_registration" | "lei" | "tax_identifier";
export type Characters = "digits" | "letters_digits";
export type EvidenceRule = {
  partyType: PartyType; scheme: Scheme; issuingCountry: string; jurisdiction: string; issuingAuthority: string;
  /** These three are null together where a rule was not described by them. Such a rule cannot be sent again as it is. */
  characters: Characters | null; minLength: number | null; maxLength: number | null;
  canEstablishParty: boolean;
};
export type PolicyVersion = {
  version: number; status: "draft" | "approved" | "retired"; ruleCount: number; isAuthor: boolean;
  preparedBy: string; preparedAt: string; changeNote: string | null;
  approvedBy: string | null; approvalReference: string | null; soleApproval: boolean | null;
  effectiveFrom: string | null; effectiveUntil: string | null; retiredBy: string | null; retireReason: string | null;
};
type Rights = { mayPrepare: boolean; mayApprove: boolean; approvesAlone: boolean };
export type PolicyList = Rights & { newest: number; inForce: number | null; versions: PolicyVersion[] };
export type PolicyDetail = Rights & PolicyVersion & { rules: EvidenceRule[] };

export const PARTY_LABELS: Record<PartyType, string> = { natural_person: "شخص", legal_entity: "شرکت" };
export const SCHEME_LABELS: Record<Scheme, string> = {
  passport: "گذرنامه", national_identity_document: "مدرک هویت ملی", residence_identifier: "مدرک اقامت",
  company_registration: "ثبت شرکت", lei: "شناسهٔ جهانی شرکت", tax_identifier: "شناسهٔ مالیاتی",
};
export const CHARACTER_LABELS: Record<Characters, string> = { digits: "فقط رقم", letters_digits: "رقم و حرف انگلیسی" };

type Shape = { parties: readonly PartyType[]; iran: boolean; country: boolean; jurisdiction: "none" | "optional" | "required"; authority: boolean; supporting: boolean };
/** What each document says about its issuer, as `identity_evidence_shape_ok` in identity-service has it. */
export const SCHEMES: Record<Scheme, Shape> = {
  passport: { parties: ["natural_person"], iran: false, country: true, jurisdiction: "none", authority: false, supporting: false },
  national_identity_document: { parties: ["natural_person"], iran: false, country: true, jurisdiction: "optional", authority: true, supporting: false },
  residence_identifier: { parties: ["natural_person"], iran: true, country: true, jurisdiction: "optional", authority: true, supporting: false },
  company_registration: { parties: ["legal_entity"], iran: false, country: true, jurisdiction: "required", authority: true, supporting: false },
  lei: { parties: ["legal_entity"], iran: false, country: false, jurisdiction: "none", authority: false, supporting: true },
  tax_identifier: { parties: ["natural_person", "legal_entity"], iran: true, country: true, jurisdiction: "optional", authority: true, supporting: true },
};
export const schemesFor = (party: PartyType): Scheme[] => (Object.keys(SCHEMES) as Scheme[]).filter((scheme) => SCHEMES[scheme].parties.includes(party));

const has = (labels: object, value: unknown): boolean => typeof value === "string" && Object.prototype.hasOwnProperty.call(labels, value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTime = (value: unknown): boolean => isText(value) && !Number.isNaN(Date.parse(value));
const orNull = (test: (value: unknown) => boolean) => (value: unknown): boolean => value === null || test(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
const hasRights = (body: Partial<Rights>): boolean => isFlag(body.mayPrepare) && isFlag(body.mayApprove) && isFlag(body.approvesAlone);

function isVersion(value: unknown): value is PolicyVersion {
  const entry = value as Partial<PolicyVersion> | null;
  if (!entry || !isCount(entry.version) || entry.version < 1 || !isCount(entry.ruleCount) || !isFlag(entry.isAuthor)) return false;
  if (!isText(entry.preparedBy) || !isTime(entry.preparedAt)) return false;
  if (![entry.changeNote, entry.approvedBy, entry.approvalReference, entry.retiredBy, entry.retireReason].every(orNull((text) => typeof text === "string"))) return false;
  if (!orNull(isFlag)(entry.soleApproval) || !orNull(isTime)(entry.effectiveFrom) || !orNull(isTime)(entry.effectiveUntil)) return false;
  // A version in force has a beginning and no end; a version that ended has its end.
  if (entry.status === "draft") return entry.effectiveFrom === null && entry.effectiveUntil === null;
  if (entry.status === "approved") return entry.effectiveFrom !== null && entry.effectiveUntil === null;
  return entry.status === "retired" && entry.effectiveUntil !== null;
}
function isRule(value: unknown): value is EvidenceRule {
  const rule = value as Partial<EvidenceRule> | null;
  if (!rule || !has(PARTY_LABELS, rule.partyType) || !has(SCHEME_LABELS, rule.scheme) || !isFlag(rule.canEstablishParty)) return false;
  if (![rule.issuingCountry, rule.jurisdiction, rule.issuingAuthority].every((text) => typeof text === "string")) return false;
  return rule.characters === null
    ? rule.minLength === null && rule.maxLength === null
    : has(CHARACTER_LABELS, rule.characters) && isCount(rule.minLength) && isCount(rule.maxLength);
}

/** Null when any version cannot be read for certain: the page must never name the wrong one as in force. */
export function parsePolicies(body: unknown): PolicyList | null {
  const list = body as Partial<PolicyList> | null;
  if (!list || !hasRights(list) || !isCount(list.newest) || !Array.isArray(list.versions) || !list.versions.every(isVersion)) return null;
  const inForce = list.versions.filter((entry) => entry.status === "approved").map((entry) => entry.version);
  if (inForce.length > 1 || (inForce[0] ?? null) !== list.inForce) return null;
  return list.newest === Math.max(0, ...list.versions.map((entry) => entry.version)) ? (list as PolicyList) : null;
}
export function parsePolicy(body: unknown): PolicyDetail | null {
  const policy = body as Partial<PolicyDetail> | null;
  return policy && hasRights(policy) && isVersion(policy) && Array.isArray((policy as PolicyDetail).rules) && (policy as PolicyDetail).rules.every(isRule)
    ? (policy as PolicyDetail) : null;
}

/** Only the newest draft can be approved; an older one was overtaken. */
export function versionState(entry: Pick<PolicyVersion, "version" | "status">, newest: number | null): { name: string; text: string; tone: StatusTone } {
  if (entry.status === "approved") return { name: "in-force", text: "در حال اجرا", tone: "good" };
  if (entry.status === "retired") return { name: "ended", text: "پایان‌یافته", tone: "plain" };
  return newest !== null && entry.version < newest
    ? { name: "overtaken", text: "پیش‌نویس کنارگذاشته", tone: "plain" }
    : { name: "draft", text: "پیش‌نویس", tone: "wait" };
}
const number = (value: number): string => value.toLocaleString("fa-IR", { useGrouping: false });
export const versionName = (version: number): string => `نسخهٔ ${number(version)}`;
/** identity-service writes this reason itself, in English, when a newer version takes the place of one. */
export function endReason(reason: string | null): string | null {
  const replaced = /^Replaced by version (\d+)$/.exec(reason ?? "");
  return replaced ? `${versionName(Number(replaced[1]))} جای آن را گرفت.` : reason;
}

export const countryOf = (code: string): string => (code === "" ? "بدون کشور صادرکننده" : countryName(code));
/** The countries that this document may name, by their Persian names. */
export function countriesFor(scheme: Scheme): { code: string; name: string }[] {
  const order = new Intl.Collator("fa");
  return COUNTRY_CODES.filter((code) => code !== "IR" || SCHEMES[scheme].iran).map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => order.compare(a.name, b.name));
}
export function numberShape(rule: EvidenceRule): string {
  if (rule.characters === null || rule.minLength === null || rule.maxLength === null) return "قالب دیگری دارد";
  const length = rule.minLength === rule.maxLength ? number(rule.minLength) : `${number(rule.minLength)} تا ${number(rule.maxLength)}`;
  return `${CHARACTER_LABELS[rule.characters]}، ${length} نویسه`;
}
const targetOf = (rule: EvidenceRule): string => [rule.partyType, rule.scheme, rule.issuingCountry, rule.jurisdiction, rule.issuingAuthority].join("|");

/** The form of one rule: what was typed, before it is read. */
export type RuleForm = {
  partyType: PartyType; scheme: Scheme; issuingCountry: string; jurisdiction: string; issuingAuthority: string;
  characters: Characters | ""; minLength: string; maxLength: string; canEstablishParty: boolean;
};
export type RuleProblems = Partial<Record<"issuingCountry" | "jurisdiction" | "issuingAuthority" | "characters" | "minLength" | "maxLength" | "rule", string>>;
export const EMPTY_RULE: RuleForm = {
  partyType: "natural_person", scheme: "passport", issuingCountry: "", jurisdiction: "", issuingAuthority: "", characters: "", minLength: "", maxLength: "", canEstablishParty: false,
};
export const ruleForm = (rule: EvidenceRule): RuleForm => ({
  ...rule, characters: rule.characters ?? "", minLength: rule.minLength === null ? "" : String(rule.minLength), maxLength: rule.maxLength === null ? "" : String(rule.maxLength),
});
/** Another document: what it cannot have goes, so that nothing unseen is sent. */
export function withScheme(form: RuleForm, scheme: Scheme): RuleForm {
  const shape = SCHEMES[scheme];
  return {
    ...form, scheme,
    issuingCountry: !shape.country || (form.issuingCountry === "IR" && !shape.iran) ? "" : form.issuingCountry,
    jurisdiction: shape.jurisdiction === "none" ? "" : form.jurisdiction,
    issuingAuthority: shape.authority ? form.issuingAuthority : "",
    canEstablishParty: form.canEstablishParty && !shape.supporting,
  };
}
const code = (text: string): string => toLatinDigits(text).trim().toUpperCase();
const length = (text: string): number | null => {
  const plain = toLatinDigits(text).trim();
  return /^\d{1,2}$/.test(plain) && Number(plain) >= 1 && Number(plain) <= MAX_LENGTH ? Number(plain) : null;
};

/** Reads the form. `others` are the remaining rules of the version: one document of one issuer has one rule. */
export function readRule(form: RuleForm, others: readonly EvidenceRule[]): { rule: EvidenceRule | null; problems: RuleProblems } {
  const shape = SCHEMES[form.scheme];
  const problems: RuleProblems = {};
  const jurisdiction = code(form.jurisdiction);
  const authority = code(form.issuingAuthority);
  const minLength = length(form.minLength);
  const maxLength = length(form.maxLength);
  if (shape.country && !COUNTRY_CODES.includes(form.issuingCountry)) problems.issuingCountry = "کشور صادرکننده را انتخاب کنید.";
  if (shape.jurisdiction === "required" && jurisdiction === "") problems.jurisdiction = "حوزهٔ ثبت را بنویسید.";
  else if (jurisdiction !== "" && form.issuingCountry !== "" && !new RegExp(`^${form.issuingCountry}(-[A-Z0-9]{1,16})?$`).test(jurisdiction)) {
    problems.jurisdiction = `با کد همین کشور شروع شود: ${form.issuingCountry} یا ${form.issuingCountry} با خط تیره و کد منطقه.`;
  }
  if (shape.authority && authority === "") problems.issuingAuthority = "کد مرجع صادرکننده را بنویسید.";
  else if (authority !== "" && !/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(authority)) problems.issuingAuthority = "فقط حرف انگلیسی، رقم، خط تیره و زیرخط، حداکثر ۶۴ نویسه.";
  if (form.characters === "") problems.characters = "نوع نویسه‌های شماره را انتخاب کنید.";
  if (minLength === null) problems.minLength = "عددی از ۱ تا ۶۴ بنویسید.";
  if (maxLength === null) problems.maxLength = "عددی از ۱ تا ۶۴ بنویسید.";
  else if (minLength !== null && maxLength < minLength) problems.maxLength = "از کمترین طول کوچک‌تر است.";
  const rule: EvidenceRule = {
    partyType: form.partyType, scheme: form.scheme, issuingCountry: form.issuingCountry, jurisdiction, issuingAuthority: authority,
    characters: form.characters || null, minLength, maxLength, canEstablishParty: form.canEstablishParty,
  };
  if (Object.keys(problems).length === 0 && others.some((other) => targetOf(other) === targetOf(rule))) {
    problems.rule = "برای همین مدرک از همین مرجع قاعده‌ای در این نسخه هست. همان را ویرایش کنید.";
  }
  return { rule: Object.keys(problems).length === 0 ? rule : null, problems };
}

/** Why this version cannot be sent yet; null when it can. */
export function versionProblem(rules: readonly EvidenceRule[], note: string): { at: "rules" | "note"; text: string } | null {
  if (rules.length === 0) return { at: "rules", text: "نسخه دست‌کم یک قاعده می‌خواهد." };
  if (rules.length > MAX_RULES) return { at: "rules", text: `نسخه حداکثر ${number(MAX_RULES)} قاعده می‌پذیرد.` };
  if (rules.some((rule) => rule.characters === null)) return { at: "rules", text: "قالب شمارهٔ بعضی قاعده‌ها را این صفحه نمی‌شناسد. آن‌ها را ویرایش یا حذف کنید." };
  return note.trim() === "" ? { at: "note", text: "بنویسید این نسخه چه چیزی را و چرا عوض می‌کند." } : null;
}

/** The codes that say that the version is no longer as the page shows it. */
export const STALE_CODES = ["EVIDENCE_POLICY_CHANGED", "EVIDENCE_POLICY_NOT_OPEN", "EVIDENCE_POLICY_NOT_IN_FORCE"] as const;
const ERRORS = new Map<string, string>([
  ["EVIDENCE_POLICY_CHANGED", "در این فاصله نسخهٔ دیگری تهیه شده است و چیزی ثبت نشد."],
  ["EVIDENCE_POLICY_NOT_OPEN", "این نسخه دیگر پیش‌نویس نیست و چیزی عوض نشد."],
  ["EVIDENCE_POLICY_NOT_IN_FORCE", "این نسخه دیگر در حال اجرا نیست و چیزی عوض نشد."],
  ["SECOND_PERSON_REQUIRED", "تأیید این نسخه با شخص دیگری است، چون آن را خودتان تهیه کرده‌اید. چیزی عوض نشد."],
  ["EVIDENCE_POLICY_NOT_FOUND", "این نسخه پیدا نشد."],
  ["FORBIDDEN", "مجوز این کار برای حساب شما ثبت نشده است. چیزی عوض نشد."],
  ["VALIDATION", "درخواست پذیرفته نشد و چیزی عوض نشد. قاعده‌ها و متن را بررسی کنید."],
]);
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const evidenceError = (errorCode: string | null, status: number): string =>
  (errorCode !== null && ERRORS.get(errorCode)) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);
