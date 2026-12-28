/**
 * Single typed source for the live Admin navigation.
 *
 * Consumed by the desktop sidebar, mobile drawer, landing shortcuts,
 * breadcrumbs, header context, active-route matching, icons, and order.
 * Group ids follow the accepted eight-group baseline in Docs/admin-menu.md §3.1; the live sidebar
 * shows the shorter display labels recorded there (2026-12-21 amendment).
 * Empty groups are omitted. Filtering is presentation only — server routes stay authoritative.
 *
 * `/security/permissions` is the implemented grant screen for catalog keys
 * (singleton Super Admin via `sessionIsSuperAdminSingleton`). It is not
 * `/security/rbac` and does not represent custom-role administration (catalog 3.8.1).
 */

export const ADMIN_COPY = {
  headerHome: "پنل مدیریت همسو",
  accessHeading: "دسترسی‌های من",
  accessHint: "برای شروع، یکی از بخش‌های در دسترس را انتخاب کنید.",
  accessEmpty: "در حال حاضر بخش دیگری برای حساب شما فعال نیست.",
  accessError: "دریافت اطلاعات دسترسی‌ها ممکن نشد.",
  retry: "تلاش مجدد",
  loadingStatus: "در حال دریافت دسترسی‌ها",
} as const;

export type AdminIconId = "home" | "mail" | "smtp" | "permissions" | "services" | "parties" | "review" | "settings";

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
        | "config:view"
        | "communications:view";
    }
  | {
      type: "anyPermission";
      keys: readonly ["identity:users:view", "identity:organizations:view"];
    }
  | { type: "singletonSuperAdmin" };

export type AdminDestination = {
  id:
    | "home"
    | "parties"
    | "kyc-queues"
    | "registration-email-delivery"
    | "smtp"
    | "permission-grants"
    | "finnotech"
    | "market-catalog"
    | "config"
    | "sms-providers"
    | "message-templates";
  href: string;
  label: string;
  description: string;
  icon: AdminIconId;
  /** Null keeps the landing as a top-level link, not a one-item group. */
  groupId: "identity" | "marketplace" | "communications" | "security" | "system" | null;
  access: AdminAccessRule;
  /** Extra breadcrumb labels between the group and the current page. */
  crumbTrail?: readonly string[];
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
    description: "بخش‌های در دسترس حساب شما.",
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
    // D-149: the catalog is the only marketplace screen whose key is catalogued, so it is the
    // only one in the sidebar. The review queue and competition monitoring keep no entry until
    // their keys are approved (rbac.md §15); nothing here is granted by default.
    id: "market-catalog",
    href: "/marketplace/catalog",
    label: "کاتالوگ محصول",
    description: "دسته‌ها، محصولات، واحدها و قالب مشخصات فنی.",
    icon: "services",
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
    id: "permission-grants",
    href: "/security/permissions",
    label: "مدیریت مجوزها",
    description: "اعطا و لغو مجوزهای حساب‌های ادمین.",
    icon: "permissions",
    groupId: "security",
    access: { type: "singletonSuperAdmin" },
  },
  {
    id: "finnotech",
    href: "/system/external-services/finnotech",
    label: "سرویس‌های فین‌تک",
    description: "اطلاعات اتصال و سرویس‌های فین‌تک.",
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

export type Breadcrumb = {
  label: string;
  href?: string;
  current?: boolean;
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

export function headerContextLabel(pathname: string, tree: NavTree): string {
  const path = normalizePath(pathname);
  if (path === "/") return ADMIN_COPY.headerHome;
  for (const group of tree.groups) {
    if (group.items.some((item) => destinationMatches(path, item))) {
      return group.label;
    }
  }
  return ADMIN_COPY.headerHome;
}

/**
 * Breadcrumbs for operational pages. Group names are text, not links.
 * Unauthorized sections are omitted; the current page title is kept because
 * the open page already shows it.
 */
export function buildBreadcrumbs(
  pathname: string,
  tree: NavTree,
  pageTitle: string,
): Breadcrumb[] | null {
  const path = normalizePath(pathname);
  if (path === "/") return null;
  const home: Breadcrumb = { label: tree.home.label, href: tree.home.href };
  for (const group of tree.groups) {
    const current = group.items.find((item) => destinationMatches(path, item));
    if (current) {
      const trail = (current.crumbTrail || []).map((label) => ({ label }));
      // On the destination's own page the crumb names the page; the sidebar label may be shorter.
      const label = path === normalizePath(current.href) && pageTitle ? pageTitle : current.label;
      return [home, { label: group.label }, ...trail, { label, current: true }];
    }
  }
  return [home, { label: pageTitle, current: true }];
}

export function activeGroupId(pathname: string, tree: NavTree): AdminGroupId | null {
  const path = normalizePath(pathname);
  const group = tree.groups.find((item) =>
    item.items.some((destination) => destinationMatches(path, destination)),
  );
  return group?.id ?? null;
}
