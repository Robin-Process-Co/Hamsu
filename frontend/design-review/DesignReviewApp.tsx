/**
 * Isolated design review of the Main shell and dashboard (main-menu.md §7).
 *
 * Renders the production presentation components (`MainShellView`, `DashboardView`) with the
 * synthetic props from `scenarios.ts`. It opens no session, calls no API, stores nothing and
 * sends no telemetry. Links never navigate; a notice names the destination instead. It is
 * built only by `design-review/build.sh` into a separate static export, never into production.
 */
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { MainShellView } from "@/components/shell/MainShellView";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { formatWorkspaceDate } from "@/components/dashboard/dashboardModel";
import { filterNavigation } from "@/lib/navigation/registry";
import { SCENARIOS, SCENARIO_ORDER, buildReview, defaultSwitches, type DataState, type Lang, type ScenarioId, type Switches } from "./scenarios";
import styles from "./design-review.module.css";

const COPY = {
  fa: {
    synthetic: "بازبینی طراحی · داده‌های ساختگی",
    note: "اجزای واقعی، داده مصنوعی؛ بدون نشست، API یا ذخیره‌سازی. D-138 فعال نیست.",
    scenario: "سناریو",
    data: "وضعیت داده",
    restrictions: "محدودیت‌ها",
    debtor: "بدهکار",
    negative: "امتیاز منفی",
    administrative: "مدیریتی",
    viewport: "نما",
    desktop: "دسکتاپ",
    mobile: "موبایل",
    language: "زبان",
    reset: "بازنشانی",
    dataStates: { ready: "کامل", loading: "در حال بارگذاری", empty: "خالی", partial: "خطای بخشی" },
    blocked: "در بازبینی مصنوعی پیوندها باز نمی‌شوند:",
  },
  en: {
    synthetic: "Design review · synthetic data",
    note: "Real components, synthetic data; no session, API or storage. D-138 is not active.",
    scenario: "Scenario",
    data: "Data state",
    restrictions: "Restrictions",
    debtor: "Debtor",
    negative: "Negative score",
    administrative: "Administrative",
    viewport: "Viewport",
    desktop: "Desktop",
    mobile: "Mobile",
    language: "Language",
    reset: "Reset",
    dataStates: { ready: "Complete", loading: "Loading", empty: "Empty", partial: "Partial failure" },
    blocked: "Links do not open in the synthetic review:",
  },
} as const;

const SYNTHETIC_NOW = new Date("2026-12-21T07:30:00.000Z");

export function DesignReviewApp() {
  const { i18n, t } = useTranslation(["dashboard", "navigation"]);
  const [lang, setLang] = useState<Lang>("fa");
  const [scenario, setScenario] = useState<ScenarioId>("all");
  const [switches, setSwitches] = useState<Switches>(defaultSwitches("all"));
  const [data, setData] = useState<DataState>("ready");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [notice, setNotice] = useState<string | null>(null);
  const c = COPY[lang];

  useEffect(() => {
    void i18n.changeLanguage(lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "fa" ? "rtl" : "ltr";
  }, [i18n, lang]);

  const review = useMemo(() => buildReview(scenario, lang, switches, data), [scenario, lang, switches, data]);
  const groups = useMemo(
    () => filterNavigation({ access: review.access, mode: "review", workspace: review.workspace.kind, badges: { notifications_unread: 2 } }),
    [review],
  );

  const reset = useCallback(() => {
    setScenario("all");
    setSwitches(defaultSwitches("all"));
    setData("ready");
    setViewport("desktop");
    setNotice(null);
  }, []);

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (href === "#main-content") return;
    event.preventDefault();
    setNotice(href);
  }

  const shell = (
    <MainShellView
      title={t("dashboard:title")}
      pathname="/dashboard"
      groups={groups}
      workspace={review.workspace}
      account={{
        email: review.content.me.email,
        contextLabel: review.workspace.organizationName ?? t(`dashboard:category.${review.content.me.accountCategory}`),
        showVerification: true,
      }}
      onSignOut={() => setNotice("sign-out")}
      onNavigate={(href) => setNotice(href)}
      persistLayout={false}
      forceNarrow={viewport === "mobile"}
    >
      <main>
        <DashboardView
          content={review.content}
          dateLabel={formatWorkspaceDate(lang, SYNTHETIC_NOW)}
          stale={false}
          refreshing={false}
          onRetry={() => undefined}
        />
      </main>
    </MainShellView>
  );

  return (
    <div className={styles.review}>
      <section className={styles.toolbar} aria-label={c.synthetic}>
        <p className={styles.label}>
          <strong>{c.synthetic}</strong>
          <span>{c.note}</span>
        </p>
        <div className={styles.controls}>
          <label className={styles.control}>
            <span>{c.scenario}</span>
            <select
              value={scenario}
              onChange={(e) => {
                const id = e.target.value as ScenarioId;
                setScenario(id);
                setSwitches(defaultSwitches(id));
              }}
            >
              {SCENARIO_ORDER.map((id) => <option key={id} value={id}>{SCENARIOS[id].label[lang]}</option>)}
            </select>
          </label>
          <label className={styles.control}>
            <span>{c.data}</span>
            <select value={data} onChange={(e) => setData(e.target.value as DataState)}>
              {(["ready", "loading", "empty", "partial"] as const).map((d) => <option key={d} value={d}>{c.dataStates[d]}</option>)}
            </select>
          </label>
          <fieldset className={styles.switches}>
            <legend>{c.restrictions}</legend>
            {(["debtor", "negative", "administrative"] as const).map((key) => (
              <label key={key} className={styles.switch}>
                <input type="checkbox" checked={switches[key]} onChange={(e) => setSwitches({ ...switches, [key]: e.target.checked })} />
                <span>{c[key]}</span>
              </label>
            ))}
          </fieldset>
          <div className={styles.segmented} role="group" aria-label={c.viewport}>
            {(["desktop", "mobile"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={viewport === v} onClick={() => setViewport(v)}>{c[v]}</button>
            ))}
          </div>
          <div className={styles.segmented} role="group" aria-label={c.language}>
            {(["fa", "en"] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} lang={l} onClick={() => setLang(l)}>{l === "fa" ? "فارسی" : "English"}</button>
            ))}
          </div>
          <button type="button" className={styles.reset} onClick={reset}>{c.reset}</button>
        </div>
        {notice ? <p className={styles.notice} role="status">{c.blocked} <bdi dir="ltr">{notice}</bdi></p> : null}
      </section>
      <div className={viewport === "mobile" ? styles.device : styles.desktop} onClickCapture={onClickCapture}>
        {viewport === "mobile" ? <div className={styles.deviceScroll}>{shell}</div> : shell}
      </div>
    </div>
  );
}
