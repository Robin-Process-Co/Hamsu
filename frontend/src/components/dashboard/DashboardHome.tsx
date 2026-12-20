import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  fetchSessionMe,
  isAuthIntegrationError,
  type SessionMeResponse,
} from "@/lib/auth/api";
import { Button } from "@/components/ui/Button";
import { IconCheck, IconInfo, IconWarning } from "@/components/icons/MaterialIcon";
import {
  actionItems,
  formatWorkspaceDate,
  isKnownCaseStatus,
  isKnownLifecycle,
  pendingActionCount,
  readinessItems,
  welcomeAction,
} from "./dashboardModel";
import styles from "./dashboard.module.css";

type LoadState =
  | { kind: "loading" }
  | { kind: "offline" }
  | { kind: "error" }
  | { kind: "ready"; me: SessionMeResponse };

function badgeClass(status: string | null, state: string): string {
  if (state === "complete" || status === "approved") return styles.badgeComplete;
  if (status === "rejected" || status === "technical_failure" || status === "correction_required") {
    return styles.badgeError;
  }
  if (status === "under_review" || status === "in_progress") return styles.badgeInfo;
  if (state === "not_recorded") return styles.badgeWarning;
  return styles.badge;
}

/**
 * Limited-account workspace. Commercial panels stay unavailable until an approved API exists.
 * Session facts come from GET /api/v1/auth/session/me.
 */
export function DashboardHome() {
  const { t } = useTranslation(["dashboard", "verification", "common"]);
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [dateLabel, setDateLabel] = useState<string | null>(null);

  useEffect(() => {
    setDateLabel(formatWorkspaceDate(router.locale ?? "fa", new Date()));
  }, [router.locale]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setState({ kind: "loading" });
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (!cancelled) setState({ kind: "offline" });
        return;
      }
      try {
        const me = await fetchSessionMe();
        if (!cancelled) setState({ kind: "ready", me });
      } catch (err) {
        if (cancelled) return;
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          void router.replace("/auth/login?expired=1");
          return;
        }
        setState({ kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, router]);

  const ready = state.kind === "ready" ? state.me : null;
  const action = ready ? welcomeAction(ready) : null;
  const steps = ready ? actionItems(ready) : [];
  const stepCount = ready ? pendingActionCount(ready) : 0;
  const readiness = ready ? readinessItems(ready) : [];
  const lifecycleLabel = ready
    ? isKnownLifecycle(ready.registrationLifecycle)
      ? t(`dashboard:lifecycleValue.${ready.registrationLifecycle}`)
      : ready.registrationLifecycle
    : null;

  return (
    <div className={styles.page}>
      {state.kind === "loading" ? (
        <div className={styles.skeleton} aria-busy="true">
          <p className="visually-hidden">{t("common:loading")}</p>
        </div>
      ) : null}
      {state.kind === "offline" ? (
        <section className={`${styles.panel} ${styles.welcomeSlot}`} role="alert">
          <h2 className={styles.panelTitle}>{t("dashboard:offlineTitle")}</h2>
          <p className={styles.muted}>{t("dashboard:offlineBody")}</p>
          <Button type="button" variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
            {t("common:tryAgain")}
          </Button>
        </section>
      ) : null}
      {state.kind === "error" ? (
        <section className={`${styles.panel} ${styles.welcomeSlot}`} role="alert">
          <div className={styles.errorBox}>
            <p className={styles.muted}>{t("dashboard:sectionError")}</p>
            <Button type="button" variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
              {t("common:tryAgain")}
            </Button>
          </div>
        </section>
      ) : null}
      {ready && action ? (
      <section className={styles.welcome} aria-labelledby="welcome-title">
        <div className={styles.welcomeCopy}>
          <p className={styles.date}>{dateLabel ?? t("dashboard:datePending")}</p>
          <h2 id="welcome-title" className={styles.greeting}>{t("dashboard:welcome")}</h2>
          <p className={styles.context}>
            <span className="ltr-isolate">{ready.email}</span>
            {" · "}
            {lifecycleLabel}
          </p>
          <div className={styles.actions}>
            <Link className={styles.primaryLink} href={action.href}>
              {t(`dashboard:${action.labelKey}`)}
            </Link>
            <span className={styles.secondaryLink}>{t("dashboard:participationBlocked")}</span>
          </div>
        </div>
        <svg className={styles.art} viewBox="0 0 180 120" aria-hidden="true">
          <path d="M8 96h164" stroke="currentColor" strokeWidth="1.25" />
          <path d="M22 96V58h28v38" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <path d="M28 70h16M28 80h16" stroke="currentColor" strokeWidth="1.25" />
          <path d="M58 96V42h46v54" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <path d="M66 54h12v10H66zM86 54h12v10H86zM66 72h12v10H66zM86 72h12v10H86z" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <path d="M112 96V68h40l12 28" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="124" cy="96" r="6" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <circle cx="150" cy="96" r="6" fill="none" stroke="currentColor" strokeWidth="1.25" />
          <path d="M36 48h8l6-10h18" fill="none" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      </section>
      ) : null}

      <div className={styles.grid}>
        <div className={styles.stack}>
          <section className={`${styles.panel} ${styles.market}`} aria-labelledby="market-title">
            <div className={styles.panelHeader}>
              <h2 id="market-title" className={styles.panelTitle}>{t("dashboard:marketTitle")}</h2>
            </div>
            <p className={styles.muted}>{t("dashboard:unavailableBody")}</p>
          </section>
          <section className={`${styles.panel} ${styles.tracking}`} aria-labelledby="tracking-title">
            <div className={styles.panelHeader}>
              <h2 id="tracking-title" className={styles.panelTitle}>{t("dashboard:trackingTitle")}</h2>
            </div>
            <p className={styles.muted}>{t("dashboard:unavailableBody")}</p>
          </section>
        </div>
        <div className={styles.stack}>
          {ready ? (
          <>
          <section className={`${styles.panel} ${styles.readiness}`} aria-labelledby="readiness-title">
            <div className={styles.panelHeader}>
              <h2 id="readiness-title" className={styles.panelTitle}>{t("dashboard:readinessTitle")}</h2>
              <span className={styles.badge}>{lifecycleLabel}</span>
            </div>
            <p className={styles.muted}>{t(`dashboard:category.${ready.accountCategory}`, { defaultValue: ready.accountCategory })}</p>
            <ul className={styles.list}>
              {readiness.map((item) => {
                const statusLabel = item.state === "complete"
                  ? t("dashboard:readinessState.complete")
                  : item.caseStatus
                    ? isKnownCaseStatus(item.caseStatus)
                      ? t(`dashboard:caseStatus.${item.caseStatus}`)
                      : t(`dashboard:caseStatus.${item.caseStatus}`, { defaultValue: item.caseStatus })
                    : t(`dashboard:readinessState.${item.state}`);
                return (
                  <li key={item.id} className={styles.item}>
                    {item.state === "complete" || item.caseStatus === "approved" ? (
                      <IconCheck decorative />
                    ) : item.state === "not_recorded" ? (
                      <IconWarning decorative />
                    ) : (
                      <IconInfo decorative />
                    )}
                    <div>
                      <p className={styles.itemTitle}>{t(item.labelKey, { defaultValue: item.id })}</p>
                    </div>
                    <span className={`${styles.badge} ${badgeClass(item.caseStatus, item.state)}`}>{statusLabel}</span>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className={`${styles.panel} ${styles.actionsPanel}`} aria-labelledby="actions-title">
            <div className={styles.panelHeader}>
              <h2 id="actions-title" className={styles.panelTitle}>{t("dashboard:actionsTitle")}</h2>
              <span className={styles.count}>{stepCount}</span>
            </div>
            {steps.length === 0 ? (
              <p className={styles.positive}>
                <IconCheck decorative />
                {t("dashboard:actionsEmpty")}
              </p>
            ) : (
              <ul className={styles.list}>
                {steps.map((step) => (
                  <li key={step.id} className={styles.item}>
                    <IconInfo decorative />
                    <div>
                      <p className={styles.itemTitle}>{t(step.labelKey, { defaultValue: step.id })}</p>
                      <p className={styles.itemMeta}>
                        {step.caseStatus
                          ? t(`dashboard:caseStatus.${step.caseStatus}`, { defaultValue: step.caseStatus })
                          : t("dashboard:readinessState.documented")}
                      </p>
                    </div>
                    <Link href={step.href}>{t("dashboard:viewStatus")}</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          </>
          ) : null}
          <section className={`${styles.panel} ${styles.notes}`} aria-labelledby="notes-title">
            <div className={styles.panelHeader}>
              <h2 id="notes-title" className={styles.panelTitle}>{t("dashboard:notificationsTitle")}</h2>
            </div>
            <p className={styles.muted}>{t("dashboard:unavailableBody")}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
