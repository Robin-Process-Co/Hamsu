/**
 * Live Admin sidebar destinations (Docs/admin-menu.md live-sidebar rule).
 * Only Approved-and-implementable + implemented routes. Proposed items stay out.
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

export type AdminNavSession = {
  permissions: string[];
  isSuperAdmin: boolean;
};

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    href: "/",
    label: "صفحه اصلی پنل",
    groupId: "overview",
    groupLabel: "نمای کلی و هوش تجاری",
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

export function groupedVisibleAdminNav(
  session: AdminNavSession,
): Array<{ groupId: string; groupLabel: string; items: AdminNavItem[] }> {
  const groups: Array<{
    groupId: string;
    groupLabel: string;
    items: AdminNavItem[];
  }> = [];
  for (const item of visibleAdminNavItems(session)) {
    const last = groups[groups.length - 1];
    if (last && last.groupId === item.groupId) {
      last.items.push(item);
    } else {
      groups.push({
        groupId: item.groupId,
        groupLabel: item.groupLabel,
        items: [item],
      });
    }
  }
  return groups;
}

export function isAdminNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
