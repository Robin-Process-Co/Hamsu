import type { NavIconName } from "@/lib/navigation/registry";
import {
  IconAccount,
  IconBusiness,
  IconDashboard,
  IconDocument,
  IconHandshake,
  IconListAlt,
  IconNotifications,
  IconSend,
  IconShield,
  IconStorefront,
  IconSupport,
  IconVerified,
  IconWallet,
} from "@/components/icons/MaterialIcon";

/** Registry icon names to the monochrome outline set. */
export const NAV_ICONS: Record<NavIconName, typeof IconDashboard> = {
  dashboard: IconDashboard,
  market: IconStorefront,
  opportunities: IconListAlt,
  offers: IconSend,
  transactions: IconHandshake,
  contracts: IconDocument,
  finance: IconWallet,
  notifications: IconNotifications,
  account: IconAccount,
  verification: IconVerified,
  organization: IconBusiness,
  security: IconShield,
  support: IconSupport,
};
