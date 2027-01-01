import { useEffect, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { sessionEnded, useHoldPhase } from "@/lib/auth/sessionHold";
import { isMarketApiError, marketApi } from "@/lib/market/api";
import type { CounterpartyFields } from "@/lib/market/types";
import { Term } from "./MarketParts";
import styles from "./market.module.css";

/** The disclosed fields of the other party. A field without a value is said to be missing, never left out. */
export function CounterpartyTerms({ fields }: { fields: CounterpartyFields | null }) {
  const { t } = useTranslation("market");
  if (!fields) return <Alert tone="info">{t("market:counterparty.unavailable")}</Alert>;
  const words = (value: string | null) => (value ? <bdi>{value}</bdi> : t("market:counterparty.missing"));
  const mobile = fields.contactMobile ? <span className="ltr-isolate">{fields.contactMobile}</span> : t("market:counterparty.missing");
  const mark = fields.syntheticTest ? <>{" "}<span className={`${styles.badge} ${styles.tone_warning}`}>{t("market:counterparty.testAccount")}</span></> : null;
  return (
    <dl className={styles.terms}>
      {fields.partyKind === "company" ? (
        <>
          <Term label={t("market:counterparty.companyName")}>{words(fields.companyName)}{mark}</Term>
          <Term label={t("market:counterparty.representativeName")}>{words(fields.representativeName)}</Term>
          <Term label={t("market:counterparty.representativeMobile")}>{mobile}</Term>
        </>
      ) : (
        <>
          <Term label={t("market:counterparty.name")}>{words(fields.name)}{mark}</Term>
          <Term label={t("market:counterparty.contactMobile")}>{mobile}</Term>
        </>
      )}
    </dl>
  );
}

type View = { step: "closed" | "reading" | "notDisclosed" | "failed" } | { step: "shown"; fields: CounterpartyFields | null };

/**
 * Who the other side of an established allocation is (Decision D-324). The server records every read,
 * so one is made only when the user asks, and none is repeated by itself. The answer lives in component
 * memory: hiding it, leaving the page and the end of the session drop it.
 */
export function Counterparty({ allocationId, alias }: { allocationId: string; alias: string }) {
  const { t } = useTranslation("market");
  const [view, setView] = useState<View>({ step: "closed" });
  /** The read whose answer still counts. */
  const current = useRef<symbol | null>(null);
  const button = useRef<HTMLDivElement>(null);
  const held = useHoldPhase() !== "none";

  useEffect(() => () => {
    current.current = null;
  }, []);
  useEffect(() => {
    if (!held) return;
    current.current = null;
    setView({ step: "closed" });
  }, [held]);

  async function read() {
    if (current.current || held) return;
    const mine = Symbol("read");
    current.current = mine;
    setView({ step: "reading" });
    let next: View;
    try {
      next = { step: "shown", fields: (await marketApi.getCounterparty(allocationId)).counterparty };
    } catch (err) {
      const code = isMarketApiError(err) ? err.code : "UNEXPECTED";
      if (current.current === mine && code === "UNAUTHORIZED") sessionEnded();
      // Any other failure says nothing about the disclosure.
      next = { step: code === "COUNTERPARTY_NOT_DISCLOSED" ? "notDisclosed" : "failed" };
    }
    if (current.current !== mine) return;
    current.current = null;
    setView(next);
  }

  function hide() {
    setView({ step: "closed" });
    // The button that was pressed is gone.
    window.requestAnimationFrame(() => button.current?.querySelector("button")?.focus());
  }

  const shown = view.step === "shown" && !held;
  return (
    <div className={styles.inlineForm}>
      <div aria-live="polite">
        {shown ? (
          <section className={styles.confirmBox} aria-label={`${t("market:counterparty.title")} ${alias}`}>
            <CounterpartyTerms fields={view.fields} />
            {view.fields ? <p className={styles.note}>{t("market:counterparty.note")}</p> : null}
            <div className={styles.actions}>
              <Button variant="tertiary" onClick={hide}>{t("market:counterparty.hide")}</Button>
            </div>
          </section>
        ) : null}
        {view.step === "notDisclosed" ? <Alert tone="info">{t("market:counterparty.notDisclosed")}</Alert> : null}
        {view.step === "failed" ? <Alert tone="warning">{t("market:counterparty.failed")}</Alert> : null}
      </div>
      {shown ? null : (
        <div ref={button} className={styles.actions}>
          <Button
            variant="secondary"
            loading={view.step === "reading"}
            aria-label={`${t(view.step === "failed" ? "market:actions.retry" : "market:counterparty.show")} ${alias}`}
            onClick={() => void read()}
          >
            {t(view.step === "failed" ? "market:actions.retry" : "market:counterparty.show")}
          </Button>
        </div>
      )}
    </div>
  );
}
