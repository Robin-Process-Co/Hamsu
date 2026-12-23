import { IconAccount, IconDocument, IconHandshake, IconListAlt, IconSend, IconStorefront, IconVerified, IconWallet } from "@/components/icons/MaterialIcon";

/** Section icon names to the monochrome outline set. */
export const SECTION_ICONS = {
  market: IconStorefront,
  opportunities: IconListAlt,
  offers: IconSend,
  transactions: IconHandshake,
  contracts: IconDocument,
  finance: IconWallet,
  verification: IconVerified,
  account: IconAccount,
} as const;
