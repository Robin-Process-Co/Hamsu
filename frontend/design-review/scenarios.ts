/**
 * SYNTHETIC design-review fixtures (main-menu.md §7, access-policy-management.md §9 step 1).
 *
 * Not production code: nothing under `src/` imports this folder, and the production build
 * never contains it. Every person, organization, record and number here is invented. The
 * D-138 matrix below is a read-only copy used to compose review scenarios; it is not a policy
 * evaluation, and D-138 stays inactive.
 */
import { CAPABILITIES, facetsForMode, type AccessMode, type AccessSnapshot, type CapabilityId } from "@/lib/access/capabilities";
import type { SessionMeResponse } from "@/lib/auth/api";
import type { WorkspaceInfo } from "@/lib/navigation/workspace";
import type { DashboardContent } from "@/components/dashboard/DashboardView";
import type { ActiveWorkPanel, ActivityItem, OpportunityRow, PriorityItem, SectionState, SummaryItem } from "@/components/dashboard/dashboardModel";

export type Lang = "fa" | "en";
type Text = Record<Lang, string>;

export type Column = "registered" | "verified" | "agreement" | "debtor" | "negative" | "eligible";

/** Copy of the canonical D-138 matrix (§2), column order fixed. Review fixture only. */
const MATRIX: Record<CapabilityId, string> = {
  dashboard: "FFFFFF",
  view_marketplace: "HRFRRF",
  opportunity_details: "HRFRRF",
  create_opportunity: "HHFHHF",
  my_opportunities: "HHFRRF",
  submit_offer: "HHFHHF",
  my_offers: "HHFRRF",
  my_transactions: "HHFRRF",
  contracts: "HHFRRF",
  fulfil_obligations: "HHFFFF",
  view_financial_status: "HRFFFF",
  pay_debt: "HHFFFF",
  notifications: "FFFFFF",
  account: "FFFFFF",
  identity_verification: "FRRRRR",
  agreement: "HFRRRR",
  support: "FFFFFF",
};
const COLUMN_INDEX: Record<Column, number> = { registered: 0, verified: 1, agreement: 2, debtor: 3, negative: 4, eligible: 5 };
const RANK: Record<AccessMode, number> = { H: 0, R: 1, F: 2 };

export function modeOf(capability: CapabilityId, column: Column): AccessMode {
  return MATRIX[capability][COLUMN_INDEX[column]] as AccessMode;
}

/** Most restrictive cell across the baseline and ceilings (D-138 §4), for the review only. */
export function composeSnapshot(baseline: Column, ceilings: Column[]): AccessSnapshot {
  const decisions: AccessSnapshot["decisions"] = {};
  for (const cap of CAPABILITIES) {
    let mode = modeOf(cap, baseline);
    for (const c of ceilings) {
      const m = modeOf(cap, c);
      if (RANK[m] < RANK[mode]) mode = m;
    }
    decisions[cap] = facetsForMode(mode);
  }
  return { source: "synthetic", decisions };
}

/* Synthetic session facts */

const NOW = "2026-12-21T07:30:00.000Z";
const later = (hours: number) => new Date(Date.parse(NOW) + hours * 3_600_000).toISOString();
const earlier = (hours: number) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();

function me(overrides: Partial<SessionMeResponse> = {}): SessionMeResponse {
  return {
    userAccountId: "synthetic-account",
    email: "reviewer.synthetic@example.test",
    accountCategory: "iranian_individual",
    registrationLifecycle: "active_restricted",
    emailVerified: true,
    passwordSet: true,
    limitedDashboard: true,
    verificationRequired: true,
    participationBlocked: true,
    mobile: {
      recorded: true,
      e164Masked: "+98912***4567",
      ownershipMatchStatus: "not_checked",
      accessVerified: false,
      manuallyVerified: false,
      smsDeliverySupported: true,
      usableForRecovery: false,
    },
    verificationCases: [],
    visualKyc: "not_submitted",
    passportRecorded: false,
    nextSteps: [],
    providers: { shahkar: true, smsOtp: true, visualKyc: true, corporateKyb: true },
    companyIdentifiersRecorded: false,
    ...overrides,
  };
}

const verifiedMobile = { ...me().mobile, ownershipMatchStatus: "matched", accessVerified: true };
const approvedIndividual = me({
  registrationLifecycle: "active",
  mobile: verifiedMobile,
  visualKyc: "submitted",
  verificationCases: [{ caseKind: "iranian_individual_kyc", status: "approved", correctionReason: null, updatedAt: earlier(72) }],
});
const approvedCorporate = me({
  email: "operator.synthetic@example.test",
  accountCategory: "legal_entity_operator",
  registrationLifecycle: "active",
  companyIdentifiersRecorded: true,
  verificationCases: ["company_kyb", "ceo_kyc", "authority"].map((caseKind) => ({ caseKind, status: "approved", correctionReason: null, updatedAt: earlier(96) })),
});

/* Synthetic records */

const products: Record<string, Text> = {
  gasoil: { fa: "گازوئیل ۵۰ ppm", en: "Gasoil 50 ppm" },
  bitumen: { fa: "قیر ۶۰/۷۰", en: "Bitumen 60/70" },
  base: { fa: "روغن پایه SN500", en: "Base oil SN500" },
  naphtha: { fa: "نفتا سبک", en: "Light naphtha" },
};

function opportunities(lang: Lang): OpportunityRow[] {
  const open: Text = { fa: "باز", en: "Open" };
  const closing: Text = { fa: "نزدیک به مهلت", en: "Closing soon" };
  const row = (id: string, p: keyof typeof products, side: "supply" | "demand", quantity: number, hours: number, status: Text, warn = false): OpportunityRow => ({
    id,
    title: `${products[p][lang]} · ${lang === "fa" ? "نمونه" : "sample"} ${id.slice(-3)}`,
    side,
    product: lang === "fa" ? `تحویل: ${["بندرعباس", "اراک", "تبریز", "آبادان"][Number(id.slice(-1)) % 4]}` : `Delivery: ${["Bandar Abbas", "Arak", "Tabriz", "Abadan"][Number(id.slice(-1)) % 4]}`,
    quantity,
    unit: lang === "fa" ? "تن" : "t",
    deadlineIso: later(hours),
    status: { tone: warn ? "warning" : "success", label: status[lang] },
    href: "#M02",
  });
  return [
    row("OPP-SYN-101", "gasoil", "supply", 1200, 50, open),
    row("OPP-SYN-102", "bitumen", "demand", 3500, 6, closing, true),
    row("OPP-SYN-103", "base", "supply", 800, 120, open),
    row("OPP-SYN-104", "naphtha", "demand", 2000, 30, open),
  ];
}

function summaries(lang: Lang, full: boolean): SummaryItem[] {
  const t = (fa: string, en: string) => (lang === "fa" ? fa : en);
  const list: SummaryItem[] = [
    { id: "market", label: t("فرصت‌های باز بازار", "Open marketplace opportunities"), scope: t("فرصت‌های قابل مشاهده برای شما", "Opportunities visible to you"), value: 24, icon: "market", href: "#M02", capability: "view_marketplace" },
    { id: "mine", label: t("فرصت‌های فعال من", "My active opportunities"), scope: t("منتشرشده و باز", "Published and open"), value: 3, icon: "opportunities", href: "#M03", capability: "my_opportunities" },
    { id: "offers", label: t("پیشنهادهای در انتظار نتیجه", "Offers awaiting a result"), scope: t("پیشنهادهای ثبت‌شده شما", "Offers you submitted"), value: 5, icon: "offers", href: "#M04", capability: "my_offers" },
    { id: "commitments", label: t("تعهدات نیازمند اقدام", "Commitments needing action"), scope: t("مدرک یا برنامه لازم", "Document or schedule needed"), value: 2, icon: "contracts", href: "#M06", capability: "contracts" },
  ];
  return full ? list : list.slice(0, 1);
}

function activeWork(lang: Lang): ActiveWorkPanel[] {
  const t = (fa: string, en: string) => (lang === "fa" ? fa : en);
  return [
    {
      id: "offers", title: t("پیشنهادهای من", "My offers"), icon: "offers", href: "#M04",
      rows: [
        { id: "o1", label: t("گازوئیل ۵۰ ppm · نمونه ۱۰۱", "Gasoil 50 ppm · sample 101"), meta: t("۶۰۰ تن", "600 t"), status: { tone: "info", label: t("در انتظار نتیجه", "Awaiting result") } },
        { id: "o2", label: t("قیر ۶۰/۷۰ · نمونه ۰۹۸", "Bitumen 60/70 · sample 098"), meta: t("۱٬۰۰۰ تن", "1,000 t"), status: { tone: "success", label: t("تخصیص یافته", "Allocated") } },
      ],
    },
    {
      id: "commitments", title: t("قراردادها و تعهدات", "Contracts and commitments"), icon: "contracts", href: "#M06",
      rows: [
        { id: "c1", label: t("برنامه بارگیری TRX-SYN-21", "Loading schedule TRX-SYN-21"), meta: t("نیازمند ارسال شما", "Needs your submission"), status: { tone: "warning", label: t("نیازمند اقدام", "Action needed") } },
      ],
    },
  ];
}

function activity(lang: Lang): ActivityItem[] {
  const t = (fa: string, en: string) => (lang === "fa" ? fa : en);
  return [
    { id: "a1", text: t("فرصت تازه‌ای مطابق محصولات شما منتشر شد.", "A new opportunity for your products was published."), timeIso: earlier(1), unread: true, href: "#M08" },
    { id: "a2", text: t("نتیجه پیشنهاد نمونه ۰۹۸ اعلام شد.", "The result of offer sample 098 was announced."), timeIso: earlier(5), unread: true, href: "#M08" },
    { id: "a3", text: t("صورتحساب کارمزد نمونه صادر شد.", "A sample platform-fee invoice was issued."), timeIso: earlier(26), unread: false, href: "#M08" },
  ];
}

function obligations(lang: Lang, debt: boolean): PriorityItem[] {
  const t = (fa: string, en: string) => (lang === "fa" ? fa : en);
  const items: PriorityItem[] = [
    { id: "loading", kind: "deadline", title: t("ارسال برنامه بارگیری TRX-SYN-21", "Send loading schedule TRX-SYN-21"), detail: t("تعهدات و قراردادها", "Contracts and commitments"), tone: "warning", icon: "contracts", href: "#M06", deadlineIso: later(20) },
  ];
  if (debt) {
    items.unshift({ id: "fee", kind: "deadline", title: t("پرداخت کارمزد پلتفرم", "Pay the platform fee"), detail: t("صورتحساب INV-1405-000001", "Invoice INV-1405-000001"), tone: "error", icon: "finance", href: "#M07", deadlineIso: later(44) });
  }
  return items;
}

/* Scenarios */

export type ScenarioId =
  | "all"
  | "registered"
  | "verified"
  | "agreement"
  | "eligible"
  | "corporate"
  | "debtor"
  | "negative"
  | "combined"
  | "correction"
  | "pending"
  | "rejected"
  | "provider";

export type DataState = "ready" | "loading" | "empty" | "partial";

export type Switches = { debtor: boolean; negative: boolean; administrative: boolean };

type ScenarioDef = {
  label: Text;
  me: SessionMeResponse;
  baseline: Column;
  ceilings: Column[];
  org: Text | null;
  displayName: Text | null;
  agreementAction: boolean;
  fullSummaries: boolean;
};

export const SCENARIOS: Record<ScenarioId, ScenarioDef> = {
  all: { label: { fa: "همه اجزا", en: "All components" }, me: me({ accountCategory: "legal_entity_operator", email: "operator.synthetic@example.test", companyIdentifiersRecorded: true, verificationCases: [{ caseKind: "company_kyb", status: "approved", correctionReason: null, updatedAt: earlier(90) }, { caseKind: "ceo_kyc", status: "under_review", correctionReason: null, updatedAt: earlier(20) }, { caseKind: "authority", status: "correction_required", correctionReason: "تصویر روزنامه رسمی خوانا نیست (synthetic)", updatedAt: earlier(4) }] }), baseline: "agreement", ceilings: ["debtor"], org: { fa: "شرکت نمونه پالایش آریا (مصنوعی)", en: "Arya Sample Refining Co. (synthetic)" }, displayName: { fa: "نماینده نمونه", en: "Sample Representative" }, agreementAction: false, fullSummaries: true },
  registered: { label: { fa: "فقط ثبت‌نام", en: "Registered only" }, me: me(), baseline: "registered", ceilings: [], org: null, displayName: null, agreementAction: false, fullSummaries: false },
  verified: { label: { fa: "احراز شده", en: "Verified" }, me: approvedIndividual, baseline: "verified", ceilings: [], org: null, displayName: { fa: "کاربر نمونه", en: "Sample User" }, agreementAction: true, fullSummaries: false },
  agreement: { label: { fa: "توافق‌نامه امضاشده", en: "Agreement signed" }, me: approvedIndividual, baseline: "agreement", ceilings: [], org: null, displayName: { fa: "کاربر نمونه", en: "Sample User" }, agreementAction: false, fullSummaries: true },
  eligible: { label: { fa: "واجد شرایط کامل", en: "Fully eligible" }, me: approvedIndividual, baseline: "eligible", ceilings: [], org: null, displayName: { fa: "کاربر نمونه", en: "Sample User" }, agreementAction: false, fullSummaries: true },
  corporate: { label: { fa: "اپراتور حقوقی", en: "Corporate operator" }, me: approvedCorporate, baseline: "eligible", ceilings: [], org: { fa: "شرکت نمونه پالایش آریا (مصنوعی)", en: "Arya Sample Refining Co. (synthetic)" }, displayName: { fa: "نماینده نمونه", en: "Sample Representative" }, agreementAction: false, fullSummaries: true },
  debtor: { label: { fa: "بدهکار", en: "Debtor" }, me: approvedIndividual, baseline: "agreement", ceilings: ["debtor"], org: null, displayName: { fa: "کاربر نمونه", en: "Sample User" }, agreementAction: false, fullSummaries: true },
  negative: { label: { fa: "امتیاز منفی", en: "Negative score" }, me: approvedIndividual, baseline: "agreement", ceilings: ["negative"], org: null, displayName: { fa: "کاربر نمونه", en: "Sample User" }, agreementAction: false, fullSummaries: true },
  combined: { label: { fa: "محدودیت‌های ترکیبی", en: "Combined restrictions" }, me: approvedIndividual, baseline: "agreement", ceilings: ["debtor", "negative"], org: null, displayName: { fa: "کاربر نمونه", en: "Sample User" }, agreementAction: false, fullSummaries: true },
  correction: { label: { fa: "نیازمند اصلاح", en: "Correction required" }, me: me({ mobile: verifiedMobile, visualKyc: "submitted", verificationCases: [{ caseKind: "iranian_individual_kyc", status: "correction_required", correctionReason: "نور ویدئو کافی نیست؛ دوباره در محیط روشن ضبط کنید. (synthetic)", updatedAt: earlier(3) }] }), baseline: "registered", ceilings: [], org: null, displayName: null, agreementAction: false, fullSummaries: false },
  pending: { label: { fa: "در انتظار بررسی", en: "Pending review" }, me: me({ mobile: verifiedMobile, visualKyc: "submitted", verificationCases: [{ caseKind: "iranian_individual_kyc", status: "under_review", correctionReason: null, updatedAt: earlier(6) }] }), baseline: "registered", ceilings: [], org: null, displayName: null, agreementAction: false, fullSummaries: false },
  rejected: { label: { fa: "تأیید نشده", en: "Not approved" }, me: me({ mobile: verifiedMobile, visualKyc: "submitted", verificationCases: [{ caseKind: "iranian_individual_kyc", status: "rejected", correctionReason: null, updatedAt: earlier(30) }] }), baseline: "registered", ceilings: [], org: null, displayName: null, agreementAction: false, fullSummaries: false },
  provider: { label: { fa: "سرویس در دسترس نیست", en: "Provider unavailable" }, me: me({ providers: { shahkar: false, smsOtp: true, visualKyc: true, corporateKyb: true } }), baseline: "registered", ceilings: [], org: null, displayName: null, agreementAction: false, fullSummaries: false },
};

export const SCENARIO_ORDER: ScenarioId[] = ["all", "registered", "verified", "agreement", "eligible", "corporate", "debtor", "negative", "combined", "correction", "pending", "rejected", "provider"];

export function defaultSwitches(id: ScenarioId): Switches {
  const def = SCENARIOS[id];
  return { debtor: def.ceilings.includes("debtor"), negative: def.ceilings.includes("negative"), administrative: false };
}

function sectionOf<T>(items: T[], data: DataState, failing = false): SectionState<T> {
  if (data === "loading") return { status: "loading" };
  if (data === "empty") return { status: "ready", items: [] };
  if (data === "partial" && failing) return { status: "error" };
  return { status: "ready", items };
}

export type ReviewModel = { content: DashboardContent; access: AccessSnapshot; workspace: WorkspaceInfo };

/** Builds the synthetic props for one scenario, language, switch set and data state. */
export function buildReview(id: ScenarioId, lang: Lang, switches: Switches, data: DataState): ReviewModel {
  const def = SCENARIOS[id];
  const ceilings: Column[] = [...(switches.debtor ? ["debtor" as const] : []), ...(switches.negative ? ["negative" as const] : [])];
  const codes = [
    ...(switches.debtor ? ["outstanding_debt" as const] : []),
    ...(switches.negative ? ["negative_score" as const] : []),
    ...(switches.administrative ? ["administrative" as const] : []),
  ];
  const access = composeSnapshot(def.baseline, ceilings);
  const workspace: WorkspaceInfo = {
    kind: def.me.accountCategory === "legal_entity_operator" ? "organization" : "personal",
    category: def.me.accountCategory,
    organizationName: def.org ? def.org[lang] : null,
  };
  const t = (fa: string, en: string) => (lang === "fa" ? fa : en);
  const operational = def.baseline !== "registered";
  const content: DashboardContent = {
    me: def.me,
    access,
    workspace,
    displayName: def.displayName ? def.displayName[lang] : null,
    restriction: codes.length > 0 ? { codes, remedy: switches.debtor ? { label: t("مشاهده و پرداخت کارمزد", "View and pay the fee"), href: "#M07" } : null } : null,
    primaryAction: def.agreementAction
      ? { label: t("بررسی و امضای توافق‌نامه همسو", "Review and sign the Hamsu agreement"), href: "#agreement" }
      : operational && !switches.debtor && modeOf("create_opportunity", def.baseline) === "F" && ceilings.length === 0
        ? { label: t("ثبت فرصت جدید", "Create an opportunity"), href: "#M03" }
        : null,
    extraPriorities: operational && def.baseline !== "verified" ? obligations(lang, switches.debtor) : null,
    summaries: operational ? (data === "ready" || data === "partial" ? summaries(lang, def.fullSummaries) : null) : null,
    opportunities: operational ? sectionOf(opportunities(lang), data, true) : null,
    activeWork: operational && def.baseline !== "verified" ? sectionOf(activeWork(lang), data) : null,
    activity: sectionOf(activity(lang), data),
  };
  return { content, access, workspace };
}
