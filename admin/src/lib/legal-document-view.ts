import { INVALID_DAY, isDay } from "./date-input";

/**
 * The legal documents of the Admin panel (Decision D-347): what the service answers, the form that is typed and the words
 * for both. identity-service checks and decides everything again; nothing here allows an operation.
 */
export const LEGAL_KINDS = ["terms", "privacy", "identity_video", "passport", "company_documents", "test_terms", "test_privacy"] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];
export const LANGUAGES = ["fa", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export type Section = { title: string; paragraphs: string[] };
export type SectionsText = { fa: Section[]; en: Section[] };
export type ConsentText = { textFa: string; textEn: string; checkboxFa: string; checkboxEn: string };
export type LegalContent = SectionsText | ConsentText;

export type DraftStatus = "draft" | "submitted" | "returned" | "published";
export type VersionRef = { version: string; validFrom: string };
export type LegalDocument = {
  kind: LegalKind;
  current: VersionRef | null;
  next: VersionRef | null;
  inEffect: boolean;
  /** Test texts only: registration was ended after this version was published. */
  ended?: boolean;
  draft: { draftId: string; status: DraftStatus; revision: number; updatedAt: string; isAuthor: boolean } | null;
};
export type LegalList = { documents: LegalDocument[]; mayWrite: boolean; mayPublish: boolean; approvesAlone: boolean };
export type DraftEvent = {
  revision: number; action: "submitted" | "returned" | "published"; operatorId: string; reason: string | null; approvalReference: string | null;
  legalReviewReference: string | null; version: string | null; soleApproval: boolean | null; at: string;
};
export type LegalDraft = {
  draftId: string; kind: LegalKind; status: DraftStatus; revision: number; isAuthor: boolean;
  shown: { revision: number; content: LegalContent; validFrom: string | null; requiresAcceptance: boolean; complete: boolean };
  revisions: Array<{ revision: number; changeNote: string; writtenBy: string; writtenAt: string }>;
  events: DraftEvent[];
};
export type LegalVersion = {
  version: string; validFrom: string; started: boolean; requiresAcceptance: boolean; publishedBy: string; publishedAt: string;
  privacyVersion: string | null; acceptedBy: number; draftId: string | null;
};
export type AcceptanceCount = { kind: LegalKind; version: string; accounts: number; accepted: number; waiting: number };

export const KIND_LABELS: Record<LegalKind, string> = {
  terms: "شرایط استفاده",
  privacy: "سیاست حریم خصوصی",
  identity_video: "رضایت پیش از احراز هویت و ویدئو",
  passport: "رضایت پیش از ثبت گذرنامه",
  company_documents: "رضایت پیش از ثبت اطلاعات شرکت",
  test_terms: "متن آزمایشی شرایط استفاده",
  test_privacy: "متن آزمایشی سیاست حریم خصوصی",
};
export const LANGUAGE_LABELS: Record<Language, string> = { fa: "فارسی", en: "انگلیسی" };
export const DRAFT_LABELS: Record<DraftStatus, string> = {
  draft: "در حال نوشتن", submitted: "در انتظار تصمیم", returned: "برگشته برای اصلاح", published: "منتشر شده",
};
export const EVENT_LABELS: Record<DraftEvent["action"], string> = { submitted: "ارسال برای تصمیم", returned: "بازگرداندن برای اصلاح", published: "انتشار" };

/** Texts of the test on Test/Stage (D-362). The service lists them there only. */
export const isTestKind = (kind: LegalKind): boolean => kind === "test_terms" || kind === "test_privacy";
export const isConsentKind = (kind: LegalKind): boolean => kind !== "terms" && kind !== "privacy" && !isTestKind(kind);
export const TEST_TEXT_NOTE =
  "این متن فقط برای آزمون است و هیچ متن واقعی را تأیید نمی‌کند. آن را فقط کسی می‌بیند که با نشانی آزمایشی ثبت‌نام می‌کند یا کرده است و در صفحه‌های عمومی نشان داده نمی‌شود. نخستین عنوان فارسی با «[آزمایشی]» و نخستین عنوان انگلیسی با «[TEST]» شروع می‌شود.";
export const isConsentText = (content: LegalContent): content is ConsentText => "textFa" in content;
export const readKind = (value: unknown): LegalKind | null => LEGAL_KINDS.find((kind) => kind === value) ?? null;
export const faNumber = (value: number | string): string => Number(value).toLocaleString("fa-IR", { useGrouping: false });

/** What people meet now. A started version is not always asked for, so that state has words of its own. */
export function forceState(document: LegalDocument): { tone: "good" | "wait" | "unsure"; label: string; note: string | null } {
  if (!document.current) return { tone: "unsure", label: "منتشر نشده", note: null };
  if (document.inEffect) return { tone: "good", label: "در حال اجرا", note: null };
  if (document.ended) return { tone: "unsure", label: "پایان‌یافته", note: "ثبت‌نام آزمایشی بسته شده است. برای بازکردن آن، مدیر ارشد نسخهٔ تازهٔ هر دو متن آزمایشی را منتشر می‌کند." };
  return {
    tone: "wait",
    label: "هنوز پرسیده نمی‌شود",
    note: isConsentKind(document.kind)
      ? "این متن وقتی از کاربر پرسیده می‌شود که شرایط استفاده و سیاست حریم خصوصی هر دو اجرا شده باشند و خود متن برای نسخهٔ کنونی حریم خصوصی منتشر شده باشد."
      : isTestKind(document.kind) ? "دو متن آزمایشی فقط با هم اجرا می‌شوند. متن دیگر هنوز شروع نشده است."
      : "شرایط استفاده و سیاست حریم خصوصی فقط با هم اجرا می‌شوند. متن دیگر هنوز شروع نشده است.",
  };
}

const ERRORS: Record<string, string> = {
  DRAFT_CHANGED: "انجام نشد، چون پیش‌نویس در این میان تغییر کرده است. وضعیت تازه خوانده شد.",
  DRAFT_NOT_OPEN: "این پیش‌نویس باز نیست و ارسال نشد. وضعیت تازه خوانده شد.",
  DRAFT_NOT_SUBMITTED: "این پیش‌نویس دیگر در انتظار تصمیم نیست و چیزی ثبت نشد. وضعیت تازه خوانده شد.",
  DRAFT_INCOMPLETE: "متن هر دو زبان و روز شروع باید کامل باشد. چیزی ثبت نشد.",
  VALID_FROM_PASSED: "روز شروع گذشته است. امروز یا روزی پس از آن را بگذارید و پیش‌نویس را ذخیره کنید.",
  VALID_FROM_TOO_EARLY: "نسخهٔ منتشرشده‌ای دیرتر از این روز شروع می‌شود. همان روز یا روزی پس از آن را بگذارید.",
  FIRST_VERSION_ASKS_EVERYBODY: "نخستین نسخهٔ هر متن را همه باید بپذیرند. گزینهٔ پذیرش دوباره را روشن کنید.",
  SECOND_PERSON_REQUIRED: "شما این پیش‌نویس را نوشته یا فرستاده‌اید. شخص دیگری باید آن را منتشر کند.",
  PRIVACY_NOT_PUBLISHED: "در روز شروع این متن، سیاست حریم خصوصی منتشرشده‌ای در کار نیست. اول آن را منتشر کنید.",
  TEST_LABEL_MISSING: "نخستین عنوان متن آزمایشی باید در فارسی با «[آزمایشی]» و در انگلیسی با «[TEST]» شروع شود. چیزی ثبت نشد.",
  SUPER_ADMIN_ONLY: "متن آزمایشی را فقط مدیر ارشد منتشر می‌کند. چیزی ثبت نشد.",
  TEST_TEXTS_CLOSED: "متن آزمایشی فقط در محیط آزمایشی وجود دارد. چیزی ثبت نشد.",
  LEGAL_DOCUMENT_NOT_FOUND: "این پیش‌نویس یا نسخه پیدا نشد و چیزی ثبت نشد.",
  VALIDATION: "درخواست پذیرفته نشد. مقدارهای نوشته‌شده را بررسی کنید.",
};
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const legalError = (code: string | null, status: number): string =>
  (code && ERRORS[code])
  || (status === 403 ? "حساب شما مجوز این کار را ندارد و چیزی ثبت نشد."
    : status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید."
      : `درخواست پذیرفته نشد (${status}).`);
/** After these the page shows an old state. */
export const isStale = (code: string | null): boolean =>
  ["DRAFT_CHANGED", "DRAFT_NOT_OPEN", "DRAFT_NOT_SUBMITTED", "SECOND_PERSON_REQUIRED", "LEGAL_DOCUMENT_NOT_FOUND"].includes(code ?? "");

// ---- The form ----

/** `body` is the text as typed: an empty line starts a new paragraph. */
export type SectionForm = { id: number; title: string; body: string };
export type TextForm = { fa: SectionForm[]; en: SectionForm[] } | ConsentText;
export type DraftForm = { text: TextForm; validFrom: string; requiresAcceptance: boolean; changeNote: string };

export const NOTE_LIMIT = 1000;
export const REASON_LIMIT = 2000;
export const REFERENCE_LIMIT = 300;
const CONTENT_LIMIT = 200_000;
const CONSENT_FIELDS = ["textFa", "textEn", "checkboxFa", "checkboxEn"] as const;

/** Tabs and the soft line breaks of a word processor, which the service refuses, become a space and a line break. */
const typed = (value: string): string => value.replace(/\r\n?|[\u000b\u2028\u2029]/g, "\n").replace(/\t/g, " ").trim();
const paragraphsOf = (body: string): string[] => typed(body).split(/\n[^\S\n]*\n\s*/).filter((paragraph) => paragraph !== "");

export function emptyForm(kind: LegalKind): DraftForm {
  const text: TextForm = isConsentKind(kind) ? { textFa: "", textEn: "", checkboxFa: "", checkboxEn: "" } : { fa: [], en: [] };
  return { text, validFrom: "", requiresAcceptance: true, changeNote: "" };
}

export function toTextForm(content: LegalContent): TextForm {
  if (isConsentText(content)) return { ...content };
  const forms = (sections: Section[]) => sections.map((section, at) => ({ id: at + 1, title: section.title, body: section.paragraphs.join("\n\n") }));
  return { fa: forms(content.fa), en: forms(content.en) };
}

export function toContent(text: TextForm): LegalContent {
  if ("textFa" in text) return { textFa: typed(text.textFa), textEn: typed(text.textEn), checkboxFa: typed(text.checkboxFa), checkboxEn: typed(text.checkboxEn) };
  const sections = (forms: SectionForm[]) => forms.map((form) => ({ title: typed(form.title).replace(/\n+/g, " "), paragraphs: paragraphsOf(form.body) }));
  return { fa: sections(text.fa), en: sections(text.en) };
}

/** The places that are still empty, in words. Submitting needs none. */
export function missingParts(content: LegalContent): string[] {
  if (isConsentText(content)) {
    const names = { textFa: "متن فارسی", textEn: "متن انگلیسی", checkboxFa: "جملهٔ کادر پذیرش به فارسی", checkboxEn: "جملهٔ کادر پذیرش به انگلیسی" };
    return CONSENT_FIELDS.filter((name) => content[name].trim() === "").map((name) => names[name]);
  }
  return LANGUAGES.flatMap((language) => {
    const name = LANGUAGE_LABELS[language];
    if (content[language].length === 0) return [`متن ${name}`];
    return content[language].flatMap((section, at) => {
      const place = `بخش ${faNumber(at + 1)} متن ${name}`;
      return [
        ...(section.title.trim() === "" ? [`عنوان ${place}`] : []),
        ...(section.paragraphs.length === 0 || section.paragraphs.some((paragraph) => paragraph.trim() === "") ? [`نوشتهٔ ${place}`] : []),
      ];
    });
  });
}

/** Both languages say the same, so they have the same sections. A hint, not a rule of the service. */
export const sectionsDiffer = (content: LegalContent): boolean =>
  !isConsentText(content) && content.fa.length > 0 && content.en.length > 0 && content.fa.length !== content.en.length;

export function saveProblem(form: DraftForm): { field: "changeNote" | "text" | "validFrom"; message: string } | null {
  if (typed(form.changeNote) === "") return { field: "changeNote", message: "بنویسید چه چیزی را تغییر داده‌اید." };
  if (JSON.stringify(toContent(form.text)).length > CONTENT_LIMIT) return { field: "text", message: "متن طولانی‌تر از اندازهٔ مجاز است و ذخیره نمی‌شود." };
  if (form.validFrom !== "" && !isDay(form.validFrom)) return { field: "validFrom", message: INVALID_DAY };
  return null;
}

/** `draftId` null: there is no open draft, and the service starts one. */
export const saveBody = (kind: LegalKind, draftId: string | null, baseRevision: number, form: DraftForm) => ({
  kind, ...(draftId === null ? {} : { draftId }), baseRevision, content: toContent(form.text), validFrom: form.validFrom || null,
  requiresAcceptance: isConsentKind(kind) || form.requiresAcceptance, changeNote: typed(form.changeNote),
});

/** Whether the newest revision is exactly what this form would save: after a lost answer it shows that the draft was saved. */
export function holdsForm(draft: LegalDraft, form: DraftForm): boolean {
  const { shown } = draft;
  const wanted = saveBody(draft.kind, null, 0, form);
  const plain = (content: LegalContent) => JSON.stringify(toContent(toTextForm(content))).normalize("NFC");
  return shown.revision === draft.revision && draft.revisions[0]?.changeNote.normalize("NFC") === wanted.changeNote.normalize("NFC")
    && plain(shown.content) === plain(wanted.content) && shown.validFrom === wanted.validFrom && shown.requiresAcceptance === wanted.requiresAcceptance;
}

// ---- Reading answers: null when anything cannot be read for certain ----

type Loose = Record<string, unknown>;
const isObject = (value: unknown): value is Loose => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === "string";
const isRef = (value: unknown): boolean => value === null || (isObject(value) && isText(value.version) && isText(value.validFrom));
const isDraftStatus = (value: unknown): boolean => typeof value === "string" && Object.prototype.hasOwnProperty.call(DRAFT_LABELS, value);

export function isContent(kind: LegalKind, value: unknown): value is LegalContent {
  if (!isObject(value)) return false;
  if (isConsentKind(kind)) return CONSENT_FIELDS.every((name) => typeof value[name] === "string");
  return LANGUAGES.every((language) => Array.isArray(value[language]) && (value[language] as unknown[]).every((section) =>
    isObject(section) && typeof section.title === "string" && Array.isArray(section.paragraphs) && section.paragraphs.every((paragraph) => typeof paragraph === "string")));
}

export function parseList(body: unknown): LegalList | null {
  if (!isObject(body) || !Array.isArray(body.documents) || ![body.mayWrite, body.mayPublish, body.approvesAlone].every(isFlag)) return null;
  const readable = body.documents.every((entry: unknown) => isObject(entry) && readKind(entry.kind) && isRef(entry.current) && isRef(entry.next) && isFlag(entry.inEffect) && (entry.ended === undefined || isFlag(entry.ended))
    && (entry.draft === null || (isObject(entry.draft) && isText(entry.draft.draftId) && isDraftStatus(entry.draft.status) && isCount(entry.draft.revision)
      && isText(entry.draft.updatedAt) && isFlag(entry.draft.isAuthor))));
  return readable ? (body as unknown as LegalList) : null;
}

export function parseDraft(body: unknown): LegalDraft | null {
  if (!isObject(body) || !isObject(body.shown) || !Array.isArray(body.revisions) || !Array.isArray(body.events)) return null;
  const kind = readKind(body.kind);
  const shown = body.shown;
  const readable = kind && isText(body.draftId) && isDraftStatus(body.status) && isCount(body.revision) && isFlag(body.isAuthor)
    && isCount(shown.revision) && isContent(kind, shown.content) && isTextOrNull(shown.validFrom) && isFlag(shown.requiresAcceptance) && isFlag(shown.complete)
    && body.revisions.every((entry: unknown) => isObject(entry) && isCount(entry.revision) && isText(entry.changeNote) && isText(entry.writtenBy) && isText(entry.writtenAt))
    && body.events.every((entry: unknown) => isObject(entry) && isCount(entry.revision) && isText(entry.action) && Object.prototype.hasOwnProperty.call(EVENT_LABELS, entry.action)
      && isText(entry.operatorId) && isText(entry.at) && [entry.reason, entry.approvalReference, entry.legalReviewReference, entry.version].every(isTextOrNull)
      && (entry.soleApproval === null || isFlag(entry.soleApproval)));
  return readable ? (body as unknown as LegalDraft) : null;
}

export function parseVersions(body: unknown): LegalVersion[] | null {
  const versions = isObject(body) ? body.versions : null;
  if (!Array.isArray(versions)) return null;
  const readable = versions.every((entry: unknown) => isObject(entry) && isText(entry.version) && isText(entry.validFrom) && isFlag(entry.started) && isFlag(entry.requiresAcceptance)
    && isText(entry.publishedBy) && isText(entry.publishedAt) && isTextOrNull(entry.privacyVersion) && isCount(entry.acceptedBy) && isTextOrNull(entry.draftId));
  return readable ? (versions as LegalVersion[]) : null;
}

export function parseText(body: unknown): LegalContent | null {
  const kind = isObject(body) ? readKind(body.kind) : null;
  return kind && isContent(kind, (body as Loose).content) ? ((body as Loose).content as LegalContent) : null;
}

export function parseReport(body: unknown): AcceptanceCount[] | null {
  const texts = isObject(body) ? body.texts : null;
  if (!Array.isArray(texts)) return null;
  return texts.every((entry: unknown) => isObject(entry) && readKind(entry.kind) && isText(entry.version) && isCount(entry.accounts) && isCount(entry.accepted) && isCount(entry.waiting))
    ? (texts as AcceptanceCount[]) : null;
}
