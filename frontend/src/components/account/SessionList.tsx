import { useTranslation } from "next-i18next/pages";
import type { AccountSession } from "@/lib/auth/api";
import { Button } from "@/components/ui/Button";
import { formatCount } from "@/components/verification/journeyModel";
import { formatSessionTime, orderSessions, sessionEndsAt } from "./sessionsModel";
import styles from "./account.module.css";

type SessionListProps = {
  sessions: AccountSession[];
  locale: string;
  pendingHandle: string | null;
  pendingOthers: boolean;
  onRevoke: (handle: string) => void;
  onRevokeOthers: () => void;
};

/**
 * Live sessions of the signed-in account (§14.1): the current one is marked and is ended only
 * by sign-out; any other one can be ended individually or all together.
 */
export function SessionList({
  sessions,
  locale,
  pendingHandle,
  pendingOthers,
  onRevoke,
  onRevokeOthers,
}: SessionListProps) {
  const { t } = useTranslation("account");
  const ordered = orderSessions(sessions);
  const others = ordered.filter((s) => !s.current).length;
  const busy = pendingOthers || pendingHandle !== null;
  return (
    <section className={styles.card} aria-labelledby="sessions-heading">
      <div className={styles.cardHeader}>
        <h2 id="sessions-heading" className={styles.cardTitle}>
          {t("sessions.title")}
        </h2>
        <p className={styles.muted}>{t("sessions.lead")}</p>
      </div>
      <ul className={styles.sessionList}>
        {ordered.map((s, index) => (
          <li key={s.handle} className={styles.sessionRow}>
            <div className={styles.sessionText}>
              <p className={styles.sessionName}>
                {s.current ? t("sessions.current") : t("sessions.other", { n: formatCount(index, locale) })}
                {s.current ? <span className={styles.badge}>{t("sessions.thisDevice")}</span> : null}
              </p>
              <dl className={styles.facts}>
                <div>
                  <dt>{t("sessions.started")}</dt>
                  <dd>{formatSessionTime(s.createdAt, locale)}</dd>
                </div>
                <div>
                  <dt>{t("sessions.lastActivity")}</dt>
                  <dd>{formatSessionTime(s.lastActivityAt, locale)}</dd>
                </div>
                <div>
                  <dt>{t("sessions.endsBy")}</dt>
                  <dd>{formatSessionTime(sessionEndsAt(s), locale)}</dd>
                </div>
              </dl>
            </div>
            {s.current ? (
              <p className={styles.muted}>{t("sessions.currentHint")}</p>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                aria-busy={pendingHandle === s.handle}
                onClick={() => onRevoke(s.handle)}
              >
                {pendingHandle === s.handle ? t("sessions.revoking") : t("sessions.revoke")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button type="button" variant="secondary" disabled={busy || others === 0} aria-busy={pendingOthers} onClick={onRevokeOthers}>
          {pendingOthers ? t("sessions.revoking") : t("sessions.revokeOthers")}
        </Button>
        {others === 0 ? <p className={styles.muted}>{t("sessions.noOthers")}</p> : null}
      </div>
    </section>
  );
}
