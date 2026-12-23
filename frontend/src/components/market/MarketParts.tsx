import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { isMarketApiError } from "@/lib/market/api";
import { formatDecimal, formatInteger } from "@/lib/market/decimal";
import { formatInstant, remaining } from "@/lib/market/time";
import type { CompetitionMode, OpportunityState } from "@/lib/market/types";
import styles from "./market.module.css";

/** Message for a failed request: the server's stable code when it is known, else a general line. */
export function ErrorText({ error }: { error: unknown }) {
  const { t } = useTranslation("market");
  const code = isMarketApiError(error) ? error.code : "UNEXPECTED";
  const key = `market:errors.${code}`;
  const text = t(key, { defaultValue: "" });
  return <>{text && text !== key ? text : t("market:errors.UNEXPECTED")}</>;
}

const SECTIONS = [
  { href: "/market", key: "nav.marketplace" },
  { href: "/opportunities", key: "nav.myOpportunities" },
  { href: "/offers", key: "nav.myOffers" },
] as const;

/** In-page section links. The application shell's own navigation is not changed (D-137). */
export function MarketNav() {
  const { t } = useTranslation("market");
  const router = useRouter();
  return (
    <nav className={styles.sectionNav} aria-label={t("market:nav.label")}>
      {SECTIONS.map((item) => {
        const active = router.pathname === item.href || router.pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`${styles.sectionLink} ${active ? styles.sectionLinkActive : ""}`}
            aria-current={active ? "page" : undefined}
          >
            {t(`market:${item.key}`)}
          </Link>
        );
      })}
    </nav>
  );
}

const STATE_TONE: Record<OpportunityState, string> = {
  Draft: "neutral",
  "Pending approval": "warning",
  Published: "info",
  Active: "success",
  Ended: "neutral",
  Allocating: "warning",
  "Closed, allocated": "success",
  "Closed, no winner": "neutral",
  Cancelled: "error",
};

export function StateBadge({ state }: { state: OpportunityState }) {
  const { t } = useTranslation("market");
  return <span className={`${styles.badge} ${styles[`tone_${STATE_TONE[state]}`]}`}>{t(`market:state.${state}`)}</span>;
}

/** Auctions and tenders differ in colour and in words: the badge is never the only cue. */
export function ModeBadge({ mode }: { mode: CompetitionMode | null }) {
  const { t } = useTranslation("market");
  if (!mode) return null;
  return <span className={`${styles.badge} ${styles[`mode_${mode}`]}`}>{t(`market:mode.${mode}`)}</span>;
}

/**
 * Coarse time left until an instant, for lists and summaries. It uses the device clock and is
 * guidance only; the competition workspace counts down on server time.
 */
export function TimeLeft({ targetIso, label, doneLabel }: { targetIso: string | null | undefined; label: string; doneLabel?: string }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  if (!targetIso || now === null) return null;
  const left = remaining(targetIso, now);
  if (left.totalMs <= 0) return doneLabel ? <span className={styles.timeLeft}>{doneLabel}</span> : null;
  const n = (value: number) => formatInteger(value, locale);
  const text =
    left.days > 0 ? t("market:timeLeft.days", { d: n(left.days), h: n(left.hours) })
    : left.hours > 0 ? t("market:timeLeft.hours", { h: n(left.hours), m: n(left.minutes) })
    : left.minutes > 0 ? t("market:timeLeft.minutes", { m: n(left.minutes) })
    : t("market:timeLeft.underMinute");
  return (
    <span className={`${styles.timeLeft} ${left.totalMs <= 3_600_000 ? styles.timeLeftSoon : ""}`}>
      {label} <strong>{text}</strong>
    </span>
  );
}

export function Amount({ value, unit }: { value: string | null | undefined; unit?: string | null }) {
  const { locale = "fa" } = useRouter();
  return (
    <span className={styles.amount}>
      <span className="ltr-isolate">{formatDecimal(value, locale)}</span>
      {unit && value ? <span className={styles.unit}> {unit}</span> : null}
    </span>
  );
}

export function Instant({ iso }: { iso: string | null | undefined }) {
  const { locale = "fa" } = useRouter();
  // Formatting depends on the runtime's time-zone data; render after mount to keep hydration stable.
  const [text, setText] = useState("");
  useEffect(() => setText(formatInstant(iso, locale)), [iso, locale]);
  return <time dateTime={iso ?? undefined}>{text || "—"}</time>;
}

type CountdownProps = {
  targetIso: string;
  /** Server-clock offset from the last server reading; null until one arrives. */
  offsetMs: number | null;
  label: string;
  doneLabel: string;
};

/**
 * Countdown on server time. Reaching zero is not a close decision: the server decides, and
 * the page says so instead of pretending the competition ended.
 */
export function Countdown({ targetIso, offsetMs, label, doneLabel }: CountdownProps) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (offsetMs === null) return;
    const tick = () => setNow(Date.now() + offsetMs);
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [offsetMs]);
  if (now === null) {
    return (
      <div className={styles.countdown}>
        <span className={styles.countdownLabel}>{label}</span>
        <span className={styles.countdownValue}>{t("market:countdown.syncing")}</span>
      </div>
    );
  }
  const left = remaining(targetIso, now);
  const two = (n: number) => formatInteger(n, locale).padStart(2, locale === "fa" ? "۰" : "0");
  const urgent = left.totalMs > 0 && left.totalMs <= 60_000;
  return (
    <div className={`${styles.countdown} ${urgent ? styles.countdownUrgent : ""}`} role="timer" aria-live="off">
      <span className={styles.countdownLabel}>{left.totalMs > 0 ? label : doneLabel}</span>
      {left.totalMs > 0 ? (
        <span className={styles.countdownValue}>
          {/* The day count follows the page direction; only the clock is isolated left-to-right. */}
          {left.days > 0 ? <span>{`${formatInteger(left.days, locale)} ${t("market:countdown.days")} `}</span> : null}
          <span className="ltr-isolate">
            {two(left.hours)}:{two(left.minutes)}:{two(left.seconds)}
          </span>
        </span>
      ) : null}
    </div>
  );
}

export function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.term}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Panel({ title, action, children, id }: { title: string; action?: ReactNode; children: ReactNode; id: string }) {
  return (
    <section id={id} className={styles.panel} aria-labelledby={`${id}-title`}>
      <header className={styles.panelHeader}>
        <h2 id={`${id}-title`} className={styles.panelTitle}>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/**
 * Secondary detail that a phone folds away and a wider screen shows open. It starts open so the
 * content is in the server-rendered page; the first effect folds it on a narrow screen, and a
 * choice the user makes afterwards is kept. Never used for prices, quantities, deadlines or status.
 */
export function FoldSection({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 720px)").matches) setOpen(false);
  }, []);
  return (
    <details className={styles.disclosure} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span>{label}</span>
        {hint ? <small>{hint}</small> : null}
      </summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}

export function LoadingBlock({ label }: { label: string }) {
  return (
    <div className={styles.loading} role="status" aria-live="polite">
      <span className={styles.skeleton} aria-hidden="true" />
      <span className={styles.skeleton} aria-hidden="true" />
      <span className={styles.skeleton} aria-hidden="true" />
      <span className="visually-hidden">{label}</span>
    </div>
  );
}

export function EmptyBlock({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <p className={styles.emptyTitle}>{title}</p>
      {body ? <p className={styles.emptyBody}>{body}</p> : null}
      {action}
    </div>
  );
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation("market");
  return (
    <div className={styles.stack}>
      <Alert tone="error"><ErrorText error={error} /></Alert>
      {onRetry ? (
        <div>
          <Button variant="secondary" onClick={onRetry}>{t("market:actions.retry")}</Button>
        </div>
      ) : null}
    </div>
  );
}
