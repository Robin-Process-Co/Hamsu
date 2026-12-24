/**
 * SYNTHETIC design-review router (main-menu.md §7). Not production code.
 *
 * Maps a navigation target (a live route or a review fragment such as `#M04`) to the page that
 * renders it. Read-only follows the scenario's access facets; a hidden capability never renders.
 */
import type { ReactNode } from "react";
import { EmptyState } from "@/components/dashboard/EmptyState";
import { canView, isReadOnly, type AccessSnapshot, type CapabilityId } from "@/lib/access/capabilities";
import type { SessionMeResponse } from "@/lib/auth/api";
import { IconLock } from "@/components/icons/MaterialIcon";
import type { DataState, Lang } from "../scenarios";
import { AccountDetailsPage, OrganizationPage, RepresentativesPage, SecurityPage, VerificationPage } from "./AccountPages";
import { NotificationsReview, SupportReview } from "./CommunicationPages";
import { COLLECTIONS } from "./content";
import { CollectionPage } from "./kit";

export const REVIEW_PAGES = ["#M02", "#M03", "#M04", "#M05", "#M06", "#M07", "#M08", "#M10", "/verification", "#M09.details", "#M09.organization", "#M09.representatives", "#M09.security"] as const;

const CAPABILITY: Record<string, CapabilityId> = {
  "#M02": "view_marketplace",
  "#M03": "my_opportunities",
  "#M04": "my_offers",
  "#M05": "my_transactions",
  "#M06": "contracts",
  "#M07": "view_financial_status",
  "#M08": "notifications",
  "#M10": "support",
  "/verification": "identity_verification",
  "#M09.details": "account",
  "#M09.organization": "account",
  "#M09.representatives": "account",
  "#M09.security": "account",
};

export function isReviewPage(target: string): boolean {
  return (REVIEW_PAGES as readonly string[]).includes(target);
}

type Props = { target: string; lang: Lang; data: DataState; access: AccessSnapshot; me: SessionMeResponse; onRetry: () => void };

export function ModuleView({ target, lang, data, access, me, onRetry }: Props): ReactNode {
  const capability = CAPABILITY[target];
  if (!capability || !canView(access, capability)) {
    return (
      <EmptyState
        icon={<IconLock decorative />}
        title={lang === "fa" ? "این بخش برای حساب شما در دسترس نیست" : "This section is not available for your account"}
        body={lang === "fa" ? "دسترسی بر اساس وضعیت حساب تعیین می‌شود." : "Access depends on your account's status."}
      />
    );
  }
  const readOnly = isReadOnly(access, capability);
  const common = { lang, data, readOnly, onRetry, me };
  // Each page keeps its own state; the key resets it when the language or data state changes.
  const key = `${target}-${lang}-${data}`;
  switch (target) {
    case "#M08":
      return <NotificationsReview key={key} {...common} />;
    case "#M10":
      return <SupportReview key={key} {...common} />;
    case "/verification":
      return <VerificationPage key={key} {...common} />;
    case "#M09.details":
      return <AccountDetailsPage key={key} {...common} />;
    case "#M09.organization":
      return <OrganizationPage key={key} {...common} />;
    case "#M09.representatives":
      return <RepresentativesPage key={key} {...common} />;
    case "#M09.security":
      return <SecurityPage key={key} {...common} />;
    default: {
      const spec = COLLECTIONS[target.slice(1) as keyof typeof COLLECTIONS];
      return <CollectionPage key={key} spec={spec} lang={lang} data={data} readOnly={readOnly} onRetry={onRetry} />;
    }
  }
}

/**
 * The static export writes Link hrefs as `/#M02` and `/verification/` (trailing-slash export);
 * the review pages are keyed `#M02` and `/verification`.
 */
export function reviewHref(raw: string): string {
  let href = raw.startsWith("/#") ? raw.slice(1) : raw;
  if (href.length > 1 && href.endsWith("/")) href = href.slice(0, -1);
  return href;
}
