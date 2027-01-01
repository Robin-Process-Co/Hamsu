/**
 * Single typed source for the live Admin navigation.
 *
 * Consumed by the desktop sidebar, mobile drawer, landing shortcuts,
 * the way back from a child page, active-route matching, icons, and order.
 * Group ids follow the accepted eight-group baseline in Docs/admin-menu.md §3.1; the live sidebar
 * shows the shorter display labels recorded there (2026-12-21 amendment).
 * Empty groups are omitted. Filtering is presentation only — server routes stay authoritative.
 *
 * `/security/permissions` is the implemented grant screen for catalog keys
 * (singleton Super Admin via `sessionIsSuperAdminSingleton`). It is not
 * `/security/rbac` and does not represent custom-role administration (catalog 3.8.1).
 */

export const ADMIN_COPY = {
  accessHeading: "دسترسی‌های من",
  accessEmpty: "در حال حاضر بخش دیگری برای حساب شما فعال نیست.",
  accessError: "دریافت اطلاعات دسترسی‌ها ممکن نشد.",
  retry: "تلاش مجدد",
  loadingStatus: "در حال دریافت دسترسی‌ها",
} as const;

export type AdminIconId = "home" | "mail" | "smtp" | "permissions" | "services" | "parties" | "review" | "settings" | "catalog" | "audit"
  | "privacy" | "category" | "opportunity" | "competition" | "confirmation" | "scanner" | "test" | "evidence";

export type AdminAccessRule =
  | { type: "activeSession" }
  | {
      type: "permission";
      key:
        | "smtp:manage"
        | "registration_email_delivery:view"
        | "finnotech:manage"
        | "identity:users:view"
        | "identity:organizations:view"
        | "kyc:queue:view"
        | "catalog:view"
        | "opportunity:review"
        | "competition:monitor"
        | "result_confirmation:view"
        | "config:view"
        | "communications:view"
        | "communications:delivery_view"
        | "audit:view"
        | "system_monitoring:view"
        | "legal_text:view";
    }
  | {
      type: "anyPermission";
      keys: readonly ("identity:users:view" | "identity:organizations:view" | "kyc:evidence_policy:prepare" | "kyc:evidence_policy:approve")[];
    }
  | { type: "singletonSuperAdmin" };

export type AdminDestination = {
  id:
    | "home"
    | "parties"
    | "kyc-queues"
    | "privacy-requests"
    | "category-corrections"
    | "test-accounts"
    | "identity-tests"
    | "evidence-policies"
    | "registration-email-delivery"
    | "smtp"
    | "permission-grants"
    | "approval-mode"
    | "audit-search"
    | "finnotech"
    | "market-opportunities"
    | "market-competitions"
    | "confirmation-reviews"
    | "market-catalog"
    | "config"
    | "sms-providers"
    | "message-templates"
    | "recipients"
    | "incident-log"
    | "delivery-log"
    | "malware-scanner"
    | "dead-letters"
    | "legal-documents";
  href: string;
  label: string;
  description: string;
  icon: AdminIconId;
  /** Null keeps the landing as a top-level link, not a one-item group. */
  groupId: "identity" | "marketplace" | "communications" | "security" | "system" | null;
  access: AdminAccessRule;
  /** Child routes reached from this destination that keep it active (no own sidebar item). */
  activeFor?: readonly string[];
};

export type AdminGroupId =
  | "overview"
  | "identity"
  | "marketplace"
  | "finance"
  | "commitments"
  | "communications"
  | "security"
  | "system";

export type AdminGroupDef = {
  id: AdminGroupId;
  label: string;
};

/** Accepted IA group order. Rendering still drops groups with no visible destinations. */
export const ADMIN_GROUPS: readonly AdminGroupDef[] = [
  { id: "overview", label: "نمای کلی و هوش تجاری" },
  { id: "identity", label: "کاربران و احراز هویت" },
  { id: "marketplace", label: "بازار و کاتالوگ" },
  { id: "finance", label: "مالی و ارز" },
  { id: "commitments", label: "تعهدات و قراردادها" },
  { id: "communications", label: "ارتباطات" },
  { id: "security", label: "امنیت و دسترسی" },
  { id: "system", label: "تنظیمات سامانه" },
];

export const ADMIN_DESTINATIONS: readonly AdminDestination[] = [
  {
    id: "home",
    href: "/",
    label: "داشبورد",
    description: "وضعیت سامانه و کارهای منتظر اقدام.",
    icon: "home",
    groupId: null,
    access: { type: "activeSession" },
  },
  {
    id: "parties",
    href: "/identity/parties",
    label: "کاربران و شرکت‌ها",
    description: "جست‌وجو و مشاهدهٔ حساب‌های کاربری و شرکت‌ها.",
    icon: "parties",
    groupId: "identity",
    access: {
      type: "anyPermission",
      keys: ["identity:users:view", "identity:organizations:view"],
    },
  },
  {
    // D-144 amendment: explicit kyc:queue:view (day-one default for the singleton Super Admin).
    // Case workspaces (/identity/kyc/cases/:id) open from the queue only.
    id: "kyc-queues",
    href: "/identity/kyc/queues",
    label: "بررسی پرونده‌ها",
    description: "پرونده‌های احراز هویت در انتظار بررسی یا اصلاح.",
    icon: "review",
    groupId: "identity",
    access: { type: "permission", key: "kyc:queue:view" },
    activeFor: ["/identity/kyc/cases"],
  },
  {
    // D-350. One page for each request opens from the list.
    id: "privacy-requests",
    href: "/identity/privacy-requests",
    label: "درخواست‌های حریم خصوصی",
    description: "درخواست‌های کاربران دربارهٔ اطلاعات خودشان.",
    icon: "privacy",
    groupId: "identity",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // D-348 item 2: the Super Admin decides. One page for each request opens from the list.
    id: "category-corrections",
    href: "/identity/category-corrections",
    label: "اصلاح نوع حساب",
    description: "درخواست‌های اصلاح ایرانی یا غیرایرانی بودن حساب.",
    icon: "category",
    groupId: "identity",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // D-362: accounts of invented people on Test/Stage. One page for each entry opens from the list.
    id: "test-accounts",
    href: "/identity/test-accounts",
    label: "حساب‌های آزمایشی",
    description: "حساب‌های اشخاص ساختگی برای آزمون معامله.",
    icon: "test",
    groupId: "identity",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // kyc-eligibility.md §14.3: the limited time for one person's own identity check on Test/Stage.
    id: "identity-tests",
    href: "/identity/identity-tests",
    label: "نوبت‌های احراز هویت",
    description: "زمان محدود برای احراز هویت واقعی یک شخص در محیط آزمایشی.",
    icon: "review",
    groupId: "identity",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // D-318, D-356: whoever prepares or approves may read. One page for each version opens from the list.
    id: "evidence-policies",
    href: "/identity/evidence-policies",
    label: "مدارک هویتی خارجی",
    description: "مدارکی که از اشخاص و شرکت‌های خارجی پذیرفته می‌شود.",
    icon: "evidence",
    groupId: "identity",
    access: { type: "anyPermission", keys: ["kyc:evidence_policy:prepare", "kyc:evidence_policy:approve"] },
  },
  {
    // D-191: reading only. Approving and rejecting stay closed.
    id: "market-opportunities",
    href: "/marketplace/opportunities",
    label: "فرصت‌ها",
    description: "صف تأیید انتشار و همهٔ فرصت‌های بازار.",
    icon: "opportunity",
    groupId: "marketplace",
    access: { type: "permission", key: "opportunity:review" },
  },
  {
    // D-192: reading only, without participant data.
    id: "market-competitions",
    href: "/marketplace/competitions",
    label: "رقابت‌ها",
    description: "وضعیت و زمان رقابت‌های جاری.",
    icon: "competition",
    groupId: "marketplace",
    access: { type: "permission", key: "competition:monitor" },
  },
  {
    // D-323. One page for each case opens from the list.
    id: "confirmation-reviews",
    href: "/marketplace/result-confirmations",
    label: "تأیید نتیجه",
    description: "نتیجه‌هایی که در مهلت خود تأیید نشده‌اند.",
    icon: "confirmation",
    groupId: "marketplace",
    access: { type: "permission", key: "result_confirmation:view" },
  },
  {
    // D-149.
    id: "market-catalog",
    href: "/marketplace/catalog",
    label: "کاتالوگ محصول",
    description: "دسته‌ها، محصولات، واحدها و قالب مشخصات فنی.",
    icon: "catalog",
    groupId: "marketplace",
    access: { type: "permission", key: "catalog:view" },
  },
  {
    id: "registration-email-delivery",
    href: "/communications/registration-email-delivery",
    label: "گزارش ارسال ایمیل",
    description: "وضعیت ارسال ایمیل‌های تأیید ثبت‌نام.",
    icon: "mail",
    groupId: "communications",
    access: { type: "permission", key: "registration_email_delivery:view" },
  },
  {
    id: "smtp",
    href: "/communications/providers/smtp",
    label: "تنظیمات ایمیل",
    description: "اتصال سرویس ارسال ایمیل.",
    icon: "smtp",
    groupId: "communications",
    access: { type: "permission", key: "smtp:manage" },
  },
  {
    id: "sms-providers",
    href: "/communications/sms-providers",
    label: "سرویس‌دهندهٔ پیامک",
    description: "خط فرستنده، اعتبارنامه و پیامک آزمایشی.",
    icon: "mail",
    groupId: "communications",
    access: { type: "permission", key: "communications:view" },
  },
  {
    id: "message-templates",
    href: "/communications/message-templates",
    label: "متن پیام‌ها",
    description: "متن پیامک، ایمیل و اعلان؛ پیش‌نویس، انتشار و تاریخچه.",
    icon: "mail",
    groupId: "communications",
    access: { type: "permission", key: "communications:view" },
  },
  {
    id: "recipients",
    href: "/communications/recipients",
    label: "گیرندگان هشدار",
    description: "گیرندگان، گروه‌ها و مسیر هر هشدار.",
    icon: "mail",
    groupId: "communications",
    access: { type: "permission", key: "communications:view" },
  },
  {
    id: "incident-log",
    href: "/communications/incident-log",
    label: "رخدادهای عملیاتی",
    description: "اختلال‌های همگام‌سازی و وضعیت آن‌ها.",
    icon: "mail",
    groupId: "communications",
    access: { type: "permission", key: "communications:view" },
  },
  {
    id: "delivery-log",
    href: "/communications/delivery-log",
    label: "پایش تحویل",
    description: "وضعیت هر ارسال و علت آن.",
    icon: "mail",
    groupId: "communications",
    access: { type: "permission", key: "communications:delivery_view" },
  },
  {
    id: "permission-grants",
    href: "/security/permissions",
    label: "مدیریت مجوزها",
    description: "اعطا و لغو مجوزهای حساب‌های ادمین.",
    icon: "permissions",
    groupId: "security",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // D-352.
    id: "approval-mode",
    href: "/security/approvals",
    label: "تعداد تأییدکنندگان",
    description: "یک یا دو نفر برای هر تأیید نهایی.",
    icon: "settings",
    groupId: "security",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // D-071: reading only. Export has its own key and is not released.
    id: "audit-search",
    href: "/audit/search",
    label: "سوابق ممیزی",
    description: "جست‌وجوی کارهای ثبت‌شده در پنل مدیریت.",
    icon: "audit",
    groupId: "security",
    access: { type: "permission", key: "audit:view" },
  },
  {
    id: "finnotech",
    href: "/system/external-services/finnotech",
    label: "سرویس‌های فینوتک",
    description: "اطلاعات اتصال و سرویس‌های فینوتک.",
    icon: "services",
    groupId: "system",
    access: { type: "permission", key: "finnotech:manage" },
  },
  {
    // D-154: shown only to an operator who holds config:view.
    id: "config",
    href: "/system/configuration",
    label: "پیکربندی عملیاتی",
    description: "مقادیر منتشرشده، پیش‌نویس‌ها، تأیید و انتشار تنظیمات.",
    icon: "settings",
    groupId: "system",
    access: { type: "permission", key: "config:view" },
  },
  {
    // D-206.
    id: "malware-scanner",
    href: "/system/malware-scanner",
    label: "بررسی بدافزار",
    description: "وضعیت اسکنر و فایل‌های در انتظار بررسی.",
    icon: "scanner",
    groupId: "system",
    access: { type: "permission", key: "system_monitoring:view" },
  },
  {
    // D-208: the Super Admin only, without a key.
    id: "dead-letters",
    href: "/system/dead-letters",
    label: "رویدادهای ناموفق",
    description: "رویدادهایی که سرویس اجرا نکرده است و اجرای دوبارهٔ آن‌ها.",
    icon: "services",
    groupId: "system",
    access: { type: "singletonSuperAdmin" },
  },
  {
    // D-347. One page for each text opens from the list.
    id: "legal-documents",
    href: "/system/legal-documents",
    label: "متن‌های حقوقی",
    description: "شرایط استفاده، حریم خصوصی و متن‌های رضایت.",
    icon: "catalog",
    groupId: "system",
    access: { type: "permission", key: "legal_text:view" },
  },
];

export type AccessContext =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      permissions: readonly string[];
      isSingletonSuperAdmin: boolean;
    };

export type NavGroup = {
  id: AdminGroupId;
  label: string;
  items: AdminDestination[];
};

export type NavTree = {
  home: AdminDestination;
  groups: NavGroup[];
};

export function normalizePath(input: string): string {
  const raw = (input || "/").split("?")[0]?.split("#")[0] || "/";
  if (raw.length > 1 && raw.endsWith("/")) return raw.slice(0, -1);
  return raw.startsWith("/") ? raw : `/${raw}`;
}

/** Segment-aware match. `/` matches only the landing. Sibling prefixes do not match. */
export function isDestinationActive(pathname: string, href: string): boolean {
  const path = normalizePath(pathname);
  const target = normalizePath(href);
  if (target === "/") return path === "/";
  return path === target || path.startsWith(`${target}/`);
}

/** Active when the path is the destination or one of its queue-reached child routes. */
export function destinationMatches(pathname: string, destination: AdminDestination): boolean {
  if (isDestinationActive(pathname, destination.href)) return true;
  return (destination.activeFor ?? []).some((href) => isDestinationActive(pathname, href));
}

export function destinationVisible(
  destination: AdminDestination,
  context: AccessContext,
): boolean {
  if (destination.access.type === "activeSession") return true;
  if (context.status !== "ready") return false;
  if (destination.access.type === "permission") {
    return context.permissions.includes(destination.access.key);
  }
  if (destination.access.type === "anyPermission") {
    return destination.access.keys.some((key) => context.permissions.includes(key));
  }
  return context.isSingletonSuperAdmin === true;
}

export function buildNavTree(context: AccessContext): NavTree {
  const home = ADMIN_DESTINATIONS.find((item) => item.id === "home");
  if (!home) {
    throw new Error("Admin landing destination is missing");
  }
  const visible = ADMIN_DESTINATIONS.filter((item) => destinationVisible(item, context));
  const groups = ADMIN_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    items: visible.filter((item) => item.groupId === group.id),
  })).filter((group) => group.items.length > 0);
  return { home, groups };
}

export function accessContextFromSnapshot(snapshot: {
  phase: "loading" | "ready" | "error" | "leaving";
  permissions: readonly string[];
  isSingletonSuperAdmin: boolean;
}): AccessContext {
  if (snapshot.phase === "ready") {
    return {
      status: "ready",
      permissions: snapshot.permissions,
      isSingletonSuperAdmin: snapshot.isSingletonSuperAdmin,
    };
  }
  if (snapshot.phase === "error") return { status: "error" };
  return { status: "loading" };
}

/**
 * The destination a child page was reached from, so the page can lead back to it. Null on a
 * destination's own page and where this account cannot open that destination.
 */
export function parentDestination(pathname: string, tree: NavTree): AdminDestination | null {
  const path = normalizePath(pathname);
  const items = tree.groups.flatMap((group) => group.items);
  const parent = items.find((item) => destinationMatches(path, item));
  return parent && normalizePath(parent.href) !== path ? parent : null;
}
