import Link from "next/link";
import { useEffect, useRef } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { HoldPhase } from "@/lib/auth/sessionHold";
import styles from "./shell.module.css";

type Props = {
  phase: Exclude<HoldPhase, "none">;
  busy: boolean;
  /** The last check found no valid session, or the state could not be read. */
  failed: boolean;
  onResume: () => void;
  onConfirm: () => void;
};

/** Shown above a page that keeps typed text after its session ended. */
export function SessionHoldNotice({ phase, busy, failed, onResume, onConfirm }: Props) {
  const { t } = useTranslation("navigation");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), [phase]);
  return (
    <div ref={box} className={styles.holdNotice} tabIndex={-1} data-session-hold={phase}>
      <Alert tone={phase === "ended" ? "error" : "info"} title={t(`navigation:sessionHold.${phase}Title`)}>
        <p>{t(`navigation:sessionHold.${phase}Body`)}</p>
        {failed ? <p>{t("navigation:sessionHold.notReady")}</p> : null}
      </Alert>
      <div className={styles.holdActions}>
        {phase === "ended" ? (
          <>
            <Link href="/auth/login?expired=1" target="_blank" rel="noopener">{t("navigation:sessionHold.signIn")}</Link>
            <Button variant="secondary" loading={busy} onClick={onResume}>{t("navigation:sessionHold.resume")}</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onConfirm}>{t("navigation:sessionHold.confirm")}</Button>
        )}
      </div>
    </div>
  );
}
