/**
 * Live Admin sidebar destinations (Docs/admin-menu.md live-sidebar rule).
 * Filter authorized implemented routes first, then omit any IA group with zero
 * remaining links — no empty headings, placeholders, or planned-note filler.
 * The eight IA groups remain documented in admin-menu.md for planning only.
 */

export type AdminNavItem = {
  href: string;
  /** Concise Persian label shown in the RTL sidebar. */
  label: string;
  /** Equivalent English label (title / accessibility; not a second visible row). */
  labelEn: string;
  groupId: string;
  groupLabel: string;
  /** Catalog permission required to show the item. */
  permission?: string;
  /** D-129/D-133 grant administration — singleton Super Admin only. */
  superAdminOnly?: boolean;
};

export type AdminNavGroup = {
  groupId: string;
  groupLabel: string;
};

export type AdminNavSession = {
  permissions: string[];
  isSuperAdmin: boolean;
};

/**
 * Owner-accepted eight top-level groups (admin-menu.md §3.1).
 * Catalog for IA orientation in docs/tests — live shell only renders groups
 * that still have visible items after permission filtering.
 */
export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  { groupId: "overview", groupLabel: "نمای کلی و هوش تجاری" },
  { groupId: "identity", groupLabel: "هویت، احراز و پشتیبانی" },
  { groupId: "marketplace", groupLabel: "بازار و کاتالوگ" },
  { groupId: "finance", groupLabel: "مالی و ارز" },
  { groupId: "commitments", groupLabel: "تعهدات و قراردادها" },
  { groupId: "communications", groupLabel: "ارتباطات و ارائه‌دهندگان" },
  { groupId: "security", groupLabel: "امنیت، RBAC و ممیزی" },
  { groupId: "system", groupLabel: "پیکربندی سامانه" },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    href: "/",
    label: "داشبورد",
    labelEn: "Dashboard",
    groupId: "overview",
    groupLabel: "نمای کلی و هوش تجاری",
  },
  {
    href: "/communications/providers/smtp",
    label: "تنظیمات SMTP",
    labelEn: "SMTP settings",
    groupId: "communications",
    groupLabel: "ارتباطات و ارائه‌دهندگان",
    permission: "smtp:manage",
  },
  {
    href: "/communications/registration-email-delivery",
    label: "گزارش تحویل ایمیل ثبت‌نام",
    labelEn: "Registration email delivery report",
    groupId: "communications",
    groupLabel: "ارتباطات و ارائه‌دهندگان",
    permission: "registration_email_delivery:view",
  },
  {
    href: "/security/permissions",
    label: "مدیریت مجوزها",
    labelEn: "Permission management",
    groupId: "security",
    groupLabel: "امنیت، RBAC و ممیزی",
    superAdminOnly: true,
  },
];

export function isNavItemVisible(
  item: AdminNavItem,
  session: AdminNavSession,
): boolean {
  if (item.superAdminOnly && !session.isSuperAdmin) return false;
  if (item.permission && !session.permissions.includes(item.permission)) {
    return false;
  }
  return true;
}

export function visibleAdminNavItems(session: AdminNavSession): AdminNavItem[] {
  return ADMIN_NAV_ITEMS.filter((item) => isNavItemVisible(item, session));
}

/**
 * Live shell groups: filter links first, then drop empty groups entirely.
 */
export function groupedAdminNavShell(
  session: AdminNavSession,
): Array<{
  groupId: string;
  groupLabel: string;
  items: AdminNavItem[];
}> {
  const visible = visibleAdminNavItems(session);
  return ADMIN_NAV_GROUPS.map((group) => ({
    groupId: group.groupId,
    groupLabel: group.groupLabel,
    items: visible.filter((item) => item.groupId === group.groupId),
  })).filter((group) => group.items.length > 0);
}

/** @deprecated Prefer groupedAdminNavShell (same empty-group omission). */
export function groupedVisibleAdminNav(
  session: AdminNavSession,
): Array<{ groupId: string; groupLabel: string; items: AdminNavItem[] }> {
  return groupedAdminNavShell(session);
}

export function isAdminNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
