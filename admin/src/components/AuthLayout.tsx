import Head from "next/head";
import type { ReactNode } from "react";
import styles from "./AuthLayout.module.css";

export type AuthSetupStep = "password" | "totp" | null;

const SETUP_STEPS: { id: AuthSetupStep; label: string }[] = [
  { id: "password", label: "تغییر رمز عبور" },
  { id: "totp", label: "ثبت و تأیید احراز هویت یک‌بارمصرف" },
];

/**
 * Separate authentication layout (admin-design-system §1.9).
 * No operational sidebar before server-confirmed setup completion.
 */
export function AuthLayout(props: {
  title: string;
  documentTitle: string;
  support?: string;
  setupStep?: AuthSetupStep;
  wide?: boolean;
  children: ReactNode;
}) {
  const setupStep = props.setupStep ?? null;
  const passwordDone = setupStep === "totp";

  return (
    <>
      <Head>
        <title>{props.documentTitle}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <main className={styles.page} dir="rtl" lang="fa">
        <div
          className={[styles.panel, props.wide ? styles.panelWide : ""].filter(Boolean).join(" ")}
        >
          <div className={styles.logoWrap}>
            <img
              className={styles.logo}
              src="/brand/Hamsu-H-Logo-FA-8192.png"
              alt="همسو"
              width={220}
              height={76}
            />
          </div>

          {setupStep ? (
            <ol className={styles.progress} aria-label="مراحل راه‌اندازی الزامی">
              {SETUP_STEPS.map((step) => {
                const current = step.id === setupStep;
                const done = step.id === "password" && passwordDone;
                return (
                  <li
                    key={step.id}
                    className={styles.progressItem}
                    aria-current={current ? "step" : undefined}
                    data-done={done ? "true" : undefined}
                  >
                    <span className={styles.progressMark} aria-hidden="true" />
                    <span>{step.label}</span>
                  </li>
                );
              })}
            </ol>
          ) : null}

          <div>
            <h1 className={styles.title}>{props.title}</h1>
            {props.support ? <p className={styles.support}>{props.support}</p> : null}
          </div>

          <div className={styles.body}>{props.children}</div>
        </div>
      </main>
    </>
  );
}
