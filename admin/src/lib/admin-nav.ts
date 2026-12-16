/**
 * Live Admin sidebar destinations (Docs/admin-menu.md live-sidebar rule).
 * Eight IA groups always appear for orientation. Only Approved-and-implementable
 * + implemented routes are actionable links. Empty groups show an honest
 * non-actionable planned note (not a fake operational page).
 */

export type AdminNavItem = {
  href: string;
  label: string;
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

/** Owner-accepted eight top-level groups (admin-menu.md §3.1). */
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
    label: "صفحه اصلی پنل",
    groupId: "overview",
    groupLabel: "نمای کلی و هوش تجاری",
  },
  {
    href: "/identity/kyc/queues",
    label: "صف‌های احراز هویت",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
  },
  {
    href: "/identity/foreign/identity",
    label: "هویت غیرایرانی",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
  },
  {
    href: "/identity/foreign/mobile",
    label: "موبایل غیرایرانی",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
  },
  {
    href: "/identity/representatives",
    label: "تغییر نماینده مجاز",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
  },
  {
    href: "/identity/config/documents",
    label: "چک‌لیست مدارک",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
    superAdminOnly: true,
  },
  {
    href: "/identity/config/providers",
    label: "ارائه‌دهنده احراز",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
    superAdminOnly: true,
  },
  {
    href: "/identity/sla",
    label: "پایش SLA احراز",
    groupId: "identity",
    groupLabel: "هویت، احراز و پشتیبانی",
  },
  {
    href: "/communications/providers/smtp",
    label: "پیکربندی SMTP",
    groupId: "communications",
    groupLabel: "ارتباطات و ارائه‌دهندگان",
    permission: "smtp:manage",
  },
  {
    href: "/communications/registration-email-delivery",
    label: "گزارش تحویل ایمیل ثبت‌نام",
    groupId: "communications",
    groupLabel: "ارتباطات و ارائه‌دهندگان",
    permission: "registration_email_delivery:view",
  },
  {
    href: "/security/permissions",
    label: "مدیریت مجوزها",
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

export function groupedAdminNavShell(
  session: AdminNavSession,
): Array<{
  groupId: string;
  groupLabel: string;
  items: AdminNavItem[];
  plannedNote: string | null;
}> {
  const visible = visibleAdminNavItems(session);
  return ADMIN_NAV_GROUPS.map((group) => {
    const items = visible.filter((item) => item.groupId === group.groupId);
    return {
      groupId: group.groupId,
      groupLabel: group.groupLabel,
      items,
      plannedNote:
        items.length === 0
          ? "هنوز مقصد زنده‌ای در این گروه فعال نیست (موارد پیشنهادی در ناوبری زنده نیستند)."
          : null,
    };
  });
}

/** @deprecated Prefer groupedAdminNavShell — retained for tests that expect non-empty groups only. */
export function groupedVisibleAdminNav(
  session: AdminNavSession,
): Array<{ groupId: string; groupLabel: string; items: AdminNavItem[] }> {
  return groupedAdminNavShell(session)
    .filter((g) => g.items.length > 0)
    .map(({ groupId, groupLabel, items }) => ({ groupId, groupLabel, items }));
}

export function isAdminNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
