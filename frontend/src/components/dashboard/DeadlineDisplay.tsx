import { useEffect, useState } from "react";
import { deadlinePresentation } from "./dashboardModel";

type DeadlineDisplayProps = {
  /** Official instant from an approved API. Browser time is not a close decision. */
  iso: string;
  label: string;
  locale: string;
  remainingLabel: (remainingMs: number) => string;
  notAuthoritative: string;
};

/**
 * Shows an absolute Tehran presentation beside a relative remainder.
 * A remainder of zero does not mean the server has closed the competition.
 */
export function DeadlineDisplay({
  iso,
  label,
  locale,
  remainingLabel,
  notAuthoritative,
}: DeadlineDisplayProps) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
  }, [iso]);
  const shown = now ? deadlinePresentation(iso, now, locale) : null;
  if (!shown) return null;
  return (
    <p>
      <span>{label}</span>
      <time dateTime={iso}>{shown.absolute}</time>
      <span>{remainingLabel(shown.remainingMs)}</span>
      <span>{notAuthoritative}</span>
    </p>
  );
}
