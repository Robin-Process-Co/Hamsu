import type { StatusTone } from "../components/ui/Status";
import { INVALID_DAY, isDay, parseTimeInput } from "./date-input";

/**
 * Receipts of payers in the panel: types, words and the checks before a command is sent
 * (Docs/proposals/payment-receipt-routes.md §4). contract-service decides every step.
 */
export const REVIEW_STATUSES = ["uploaded", "under_review", "accepted_for_confirmation", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REJECTION_REASONS = ["unreadable", "wrong_invoice", "amount_mismatch", "payment_not_found", "duplicate", "other"] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export type QueuedReceipt = {
  receiptId: string; invoiceId: string; transactionReference: string | null; reviewStatus: ReviewStatus; uploadedAt: string;
  /** Other receipts, of any invoice and party, that state the same transaction reference. */
  sameReferenceCount: number;
};
export type ReceiptQueue = { items: QueuedReceipt[]; nextAfter: string | null };
export type ReviewStep = { from: ReviewStatus; to: ReviewStatus; actorId: string; note: string | null; reviewedAt: string };
export type InvoiceReceipt = QueuedReceipt & {
  rejectionReason: RejectionReason | null; uploaderPartyId: string; contentType: string | null; sizeBytes: number | null; reviews: ReviewStep[];
};
/** The texts entered for the rejection reasons. A reason or language without one has the text of the payer's page. */
export type ReasonTexts = Partial<Record<RejectionReason, { fa: string | null; en: string | null }>>;
export type InvoiceReceipts = { invoiceId: string; receipts: InvoiceReceipt[]; rejectionReasonTexts?: ReasonTexts };

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isTextOrNull = (value: unknown): boolean => value === null || isText(value);
const isTime = (value: unknown): boolean => isText(value) && !Number.isNaN(Date.parse(value));
const isStatus = (value: unknown): boolean => (REVIEW_STATUSES as readonly unknown[]).includes(value);

const isQueued = (item: Partial<QueuedReceipt> | null): boolean =>
  Boolean(item) && isText(item!.receiptId) && isText(item!.invoiceId) && isTextOrNull(item!.transactionReference) && isStatus(item!.reviewStatus) &&
  isTime(item!.uploadedAt) && Number.isInteger(item!.sameReferenceCount) && item!.sameReferenceCount! >= 0;
const isStep = (step: Partial<ReviewStep> | null): boolean =>
  Boolean(step) && isStatus(step!.from) && isStatus(step!.to) && isText(step!.actorId) && isTextOrNull(step!.note) && isTime(step!.reviewedAt);

/** Null when any receipt cannot be read for certain: a decision needs all of it. */
export function parseReceiptQueue(body: unknown): ReceiptQueue | null {
  const page = body as Partial<ReceiptQueue> | null;
  return page && Array.isArray(page.items) && page.items.every(isQueued) && isTextOrNull(page.nextAfter) ? (page as ReceiptQueue) : null;
}
export function parseInvoiceReceipts(body: unknown): InvoiceReceipts | null {
  const page = body as Partial<InvoiceReceipts> | null;
  if (!page || !isText(page.invoiceId) || !Array.isArray(page.receipts)) return null;
  const readable = page.receipts.every((item: Partial<InvoiceReceipt> | null) =>
    isQueued(item) && isText(item!.uploaderPartyId) && isTextOrNull(item!.contentType) && (item!.sizeBytes === null || Number.isInteger(item!.sizeBytes)) &&
    (item!.rejectionReason === null || (REJECTION_REASONS as readonly unknown[]).includes(item!.rejectionReason)) &&
    Array.isArray(item!.reviews) && item!.reviews.every(isStep));
  const texts = page.rejectionReasonTexts ?? {};
  const known = typeof texts === "object" && Object.values(texts).every((text) => isTextOrNull(text?.fa) && isTextOrNull(text?.en));
  return readable && known ? (page as InvoiceReceipts) : null;
}

/** An accepted receipt is evidence and no payment, so its words say what it was accepted for. */
export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  uploaded: "در انتظار بررسی", under_review: "در حال بررسی", accepted_for_confirmation: "پذیرفته برای تأیید پرداخت", rejected: "ردشده",
};
export const REVIEW_TONES: Record<ReviewStatus, StatusTone> = { uploaded: "wait", under_review: "wait", accepted_for_confirmation: "good", rejected: "bad" };
/** What the payer reads on their own page, word for word, where no text was entered for the reason. */
export const REASON_LABELS: Record<RejectionReason, string> = {
  unreadable: "رسید خوانا نیست.", wrong_invoice: "رسید به این صورتحساب مربوط نیست.", amount_mismatch: "مبلغ رسید با صورتحساب یکی نیست.",
  payment_not_found: "این پرداخت در حساب رسمی پیدا نشد.", duplicate: "این رسید پیش‌تر فرستاده شده است.", other: "رسید پذیرفته نشد.",
};

export const reasonText = (reason: RejectionReason, texts: ReasonTexts | undefined): string => texts?.[reason]?.fa || REASON_LABELS[reason];

const FILES = new Map([["image/jpeg", ["تصویر JPEG", "jpg"]], ["image/png", ["تصویر PNG", "png"]], ["image/webp", ["تصویر WebP", "webp"]], ["application/pdf", ["فایل PDF", "pdf"]]]);
export const fileKind = (contentType: string): string => FILES.get(contentType)?.[0] ?? contentType;
export const fileName = (receipt: InvoiceReceipt): string => `receipt-${shortId(receipt.receiptId)}.${FILES.get(receipt.contentType ?? "")?.[1] ?? "bin"}`;
export const fileSize = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("fa-IR")} کیلوبایت` : `${(bytes / 1024 / 1024).toLocaleString("fa-IR", { maximumFractionDigits: 1 })} مگابایت`;
export const shortId = (id: string): string => id.slice(0, 8);

export const NOTE_LIMIT = 1000;
export const EVIDENCE_LIMIT = 500;
/** The service takes one line without control characters. */
export const oneLine = (value: string): string => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

/** The time of a bank record as it was typed: Tehran has had one offset all year since 2022. */
export function tehranInstant(day: string, time: string): string | null {
  const clock = parseTimeInput(time);
  return isDay(day) && clock !== null ? `${day}T${clock}:00+03:30` : null;
}

export type Decision = { to: "" | "accepted_for_confirmation" | "rejected"; reasonCode: "" | RejectionReason; note: string };
export function decisionProblems(form: Decision): { to?: string; reasonCode?: string; note?: string } {
  if (form.to === "") return { to: "نتیجهٔ بررسی را انتخاب کنید." };
  if (form.to !== "rejected") return {};
  return {
    ...(form.reasonCode === "" ? { reasonCode: "دلیلی را که پرداخت‌کننده می‌بیند انتخاب کنید." } : {}),
    ...(oneLine(form.note) === "" ? { note: "برای رد رسید، یادداشت داخلی لازم است." } : {}),
  };
}
export const decisionBody = (form: Decision): Record<string, string> => ({
  to: form.to, expectedStatus: "under_review",
  ...(oneLine(form.note) ? { note: oneLine(form.note) } : {}),
  ...(form.to === "rejected" ? { reasonCode: form.reasonCode } : {}),
});

export type Confirmation = { day: string; time: string; evidence: string; note: string };
export function confirmationProblems(form: Confirmation): { day?: string; time?: string; evidence?: string } {
  return {
    ...(form.day === "" ? { day: "روز واریز را وارد کنید." } : isDay(form.day) ? {} : { day: INVALID_DAY }),
    ...(parseTimeInput(form.time) === null ? { time: "ساعت و دقیقهٔ واریز را وارد کنید، مانند ۰۹:۱۵." } : {}),
    ...(oneLine(form.evidence) === "" ? { evidence: "نشانی مدرک بانکی را بنویسید." } : {}),
  };
}
/** `requestId` stays the same until the confirmation is recorded, so a repeat never makes a second one. */
export const confirmationBody = (requestId: string, form: Confirmation): Record<string, string> => ({
  requestId, paidAt: tehranInstant(form.day, form.time) ?? "", evidenceReference: oneLine(form.evidence), ...(oneLine(form.note) ? { justification: oneLine(form.note) } : {}),
});

/** The codes that say that somebody else moved the receipt meanwhile. */
export const STALE_CODES = ["RECEIPT_REVIEW_CHANGED", "RECEIPT_REVIEW_FINAL", "RECEIPT_REVIEW_STEP_NOT_ALLOWED"] as const;

const NOT_SET_UP = "رسیدهای پرداخت روی این سرور هنوز راه‌اندازی نشده است.";
const ERRORS = new Map<string, string>([
  ["FINANCIAL_COMMAND_DISABLED", NOT_SET_UP],
  ["ADMIN_COMMAND_UNCONFIGURED", NOT_SET_UP],
  ["MARKET_COMMAND_UNAVAILABLE", "سرویس رسیدها در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید."],
  ["AUDIT_UNAVAILABLE", "دیدن رسید در سوابق ثبت نشد، پس چیزی نشان داده نمی‌شود. کمی بعد دوباره تلاش کنید."],
  ["PERMISSION_LOOKUP_FAILED", "بررسی مجوز ممکن نشد و چیزی عوض نشد."],
  ["PERMISSION_KEY_NOT_APPROVED", "سرویس رسیدها این مجوز را برای این کار نمی‌پذیرد. چیزی ثبت نشد."],
  ["FORBIDDEN", "حساب شما مجوز این کار را ندارد. چیزی ثبت نشد."],
  ["RECEIPT_REVIEW_CHANGED", "وضعیت این رسید در این میان عوض شده و چیزی ثبت نشد. وضعیت تازه را ببینید."],
  ["RECEIPT_REVIEW_FINAL", "دربارهٔ این رسید پیش‌تر تصمیم گرفته شده و چیزی ثبت نشد."],
  ["RECEIPT_REVIEW_STEP_NOT_ALLOWED", "این کار در وضعیت فعلی رسید ممکن نیست و چیزی ثبت نشد."],
  ["RECEIPT_STORAGE_UNAVAILABLE", "محل نگهداری فایل‌ها در دسترس نیست. کمی بعد دوباره تلاش کنید."],
  ["RECEIPT_FILE_NOT_AVAILABLE", "برای این رسید فایل قابل دریافتی ثبت نشده است."],
  ["INVOICE_ALREADY_CONFIRMED", "پرداخت این صورتحساب پیش‌تر تأیید شده است. تأیید دیگری ثبت نشد."],
  ["INVOICE_NOT_CONFIRMABLE", "این صورتحساب در وضعیتی نیست که پرداخت آن تأیید شود. چیزی ثبت نشد."],
  ["INVOICE_AMOUNT_INVALID", "مبلغ این صورتحساب قابل تأیید نیست. چیزی ثبت نشد."],
  ["CURRENCY_NOT_ENABLED", "فقط پرداخت صورتحساب ریالی تأیید می‌شود. چیزی ثبت نشد."],
  ["INVOICE_SOURCE_UNAVAILABLE", "صورتحساب از سرویس مالی خوانده نشد و تأییدی ثبت نشد. کمی بعد دوباره تلاش کنید."],
  ["PAYMENT_DATED_IN_FUTURE", "زمان واریز هنوز نرسیده است. زمان ثبت‌شده در مدرک بانکی را وارد کنید."],
  ["REQUEST_ID_REUSED", "درخواست قبلی شما ثبت شده است، با زمان یا نشانی مدرکی که آن بار نوشته بودید. آنچه اکنون نوشته‌اید ثبت نشد."],
  ["SYNTHETIC_ACCOUNT_REQUIRED", "اینجا فقط برای حساب‌های آزمایشیِ جاری تصمیم ثبت می‌شود و طرف این صورتحساب یکی از آن‌ها نیست. چیزی ثبت نشد."],
  ["SYNTHETIC_STANDING_UNAVAILABLE", "اکنون نمی‌شود بررسی کرد که طرف این صورتحساب حساب آزمایشی است. چیزی ثبت نشد. کمی بعد دوباره تلاش کنید."],
  ["NOT_FOUND", "این مورد پیدا نشد."],
  ["VALIDATION", "درخواست پذیرفته نشد. آنچه وارد کرده‌اید را بررسی کنید."],
  ["VALIDATION_FAILED", "درخواست پذیرفته نشد. آنچه وارد کرده‌اید را بررسی کنید."],
]);
/** For an answer that proves that nothing was changed; an unknown outcome has the notice of the page. */
export const receiptError = (code: string | null, status: number): string =>
  (code !== null && ERRORS.get(code)) || (status === 503 ? "سرویس در دسترس نیست و چیزی عوض نشد. کمی بعد دوباره تلاش کنید." : `درخواست پذیرفته نشد (${status}).`);
const COMPARISONS = ["consistent", "confirmation_not_applied", "withdrawal_not_applied", "settled_without_confirmation", "settled_unverified_after_withdrawal", "confirmation_on_voided_invoice"] as const;
export type PaymentState = {
  invoiceId: string;
  /** As the invoice service states it at this moment. */
  invoice: { number: string | null; status: string; amount: string; currency: string; syntheticTest: boolean; dueAt: string | null };
  confirmations: Array<{
    position: number; paidAt: string; confirmedAt: string; amount: string; currency: string; eventPublished: boolean | null;
    withdrawnAt: string | null; withdrawalEventPublished: boolean | null;
  }>;
  confirmationInForce: boolean;
  state: (typeof COMPARISONS)[number];
};

const isAmount = (value: unknown): boolean => typeof value === "string" && /^\d+(\.\d+)?$/.test(value);
const isTimeOrNull = (value: unknown): boolean => value === null || isTime(value);
const isFlagOrNull = (value: unknown): boolean => value === null || typeof value === "boolean";

/** Null when any part cannot be read for certain, a comparison with an unknown name included: that is never shown as agreement. */
export function parsePaymentState(body: unknown): PaymentState | null {
  const page = body as Partial<PaymentState> | null;
  const invoice = page?.invoice as Partial<PaymentState["invoice"]> | null | undefined;
  const readable = Boolean(page) && isText(page!.invoiceId) && Boolean(invoice) &&
    isTextOrNull(invoice!.number) && isText(invoice!.status) && isAmount(invoice!.amount) && isText(invoice!.currency) && typeof invoice!.syntheticTest === "boolean" && isTimeOrNull(invoice!.dueAt) &&
    typeof page!.confirmationInForce === "boolean" && (COMPARISONS as readonly unknown[]).includes(page!.state) &&
    Array.isArray(page!.confirmations) && page!.confirmations.every((item: Partial<PaymentState["confirmations"][number]> | null) =>
      Boolean(item) && Number.isInteger(item!.position) && isTime(item!.paidAt) && isTime(item!.confirmedAt) && isAmount(item!.amount) && isText(item!.currency) &&
      isFlagOrNull(item!.eventPublished) && isTimeOrNull(item!.withdrawnAt) && isFlagOrNull(item!.withdrawalEventPublished));
  return readable ? (page as PaymentState) : null;
}

/** What a difference between the two records means. Null while they agree. */
export const COMPARISON_WORDS: Record<PaymentState["state"], string | null> = {
  consistent: null,
  confirmation_not_applied: "تأیید پرداخت ثبت شده است، ولی سرویس مالی هنوز این صورتحساب را تسویه‌شده نشان نمی‌دهد. کمی بعد دوباره بخوانید.",
  withdrawal_not_applied: "تأیید پرداخت پس گرفته شده است، ولی سرویس مالی هنوز این صورتحساب را تسویه‌شده نشان می‌دهد. کمی بعد دوباره بخوانید.",
  settled_without_confirmation: "سرویس مالی این صورتحساب را تسویه‌شده نشان می‌دهد، ولی هیچ تأیید پرداختی برای آن ثبت نشده است. این اختلاف باید بررسی شود.",
  settled_unverified_after_withdrawal: "یک تأیید پرداخت برقرار است و یکی پیش‌تر پس گرفته شده. معلوم نیست سرویس مالی این صورتحساب را با کدام‌یک تسویه کرده است. این مورد باید بررسی شود.",
  confirmation_on_voided_invoice: "این صورتحساب ابطال شده است، ولی یک تأیید پرداخت برای آن برقرار مانده. این اختلاف باید بررسی شود.",
};

/** An exact amount in Persian digits. It is never turned into a floating number. */
export function amountText(amount: string, currency: string): string {
  const [whole, part = ""] = amount.split(".");
  const rest = part.replace(/0+$/, "");
  const digits = [...rest].map((digit) => Number(digit).toLocaleString("fa-IR")).join("");
  return `${BigInt(whole).toLocaleString("fa-IR")}${digits ? `٫${digits}` : ""} ${currency === "IRR" ? "ریال" : currency}`;
}

const NO_STATE = "صورتحساب اکنون از سرویس مالی خوانده نمی‌شود. مبلغ و وضعیت آن معلوم نیست.";
export const PAYMENT_WORDS = {
  forbidden: "دیدن وضعیت پرداخت مجوز جداگانه‌ای می‌خواهد که حساب شما ندارد.", missing: "سرویس مالی چنین صورتحسابی ندارد.",
  codes: new Map<string, string>([["INVOICE_SOURCE_UNAVAILABLE", NO_STATE], ["MARKET_COMMAND_UNAVAILABLE", NO_STATE], ...["FINANCIAL_COMMAND_DISABLED", "ADMIN_COMMAND_UNCONFIGURED", "AUDIT_UNAVAILABLE"].map((code) => [code, ERRORS.get(code)!] as [string, string])]),
};
/** The words of a read that failed for a reason the operator can act on. */
export const READ_WORDS = {
  forbidden: "دیدن رسیدهای پرداخت مجوز جداگانه‌ای می‌خواهد که حساب شما ندارد.", missing: "این مورد پیدا نشد.",
  codes: new Map<string, string>(["FINANCIAL_COMMAND_DISABLED", "ADMIN_COMMAND_UNCONFIGURED", "AUDIT_UNAVAILABLE"].map((code) => [code, ERRORS.get(code)!] as const)),
};
