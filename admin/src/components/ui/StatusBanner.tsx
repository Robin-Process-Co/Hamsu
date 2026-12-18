import type { ReactNode } from "react";
import styles from "./StatusBanner.module.css";

type Tone = "error" | "success" | "warning" | "info";

const LABELS: Record<Tone, string> = {
  error: "خطا",
  success: "موفق",
  warning: "هشدار",
  info: "اطلاع",
};

export function StatusBanner(props: {
  tone: Tone;
  children: ReactNode;
  role?: "alert" | "status";
}) {
  const role = props.role || (props.tone === "error" ? "alert" : "status");
  return (
    <div className={[styles.banner, styles[props.tone]].join(" ")} role={role}>
      <svg
        className={styles.icon}
        viewBox="0 0 20 20"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M10 6v5M10 13.5h.01"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      <p className={styles.body}>
        <span className="visually-hidden">{LABELS[props.tone]}: </span>
        {props.children}
      </p>
    </div>
  );
}
