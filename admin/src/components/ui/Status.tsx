import type { ReactNode } from "react";
import styles from "./Status.module.css";

export type StatusTone = "good" | "bad" | "wait" | "unsure" | "plain";

const MARKS: Record<StatusTone, string> = {
  good: "m6.5 10.2 2.4 2.4 4.6-5",
  bad: "m7.2 7.2 5.6 5.6m0-5.6-5.6 5.6",
  wait: "M10 6.2V10l2.6 1.8",
  unsure: "M8 8.2a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6 1v.4M10 13.6h.01",
  plain: "M6.8 10h6.4",
};

/**
 * A state in words with a mark of its own shape, so it never depends on colour alone. `plain` is for a state that is over or
 * only noted: neither good nor bad, and nothing waits.
 */
export function Status(props: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className={styles.status} data-tone={props.tone}>
      <svg viewBox="0 0 20 20" width={18} height={18} aria-hidden="true" focusable="false">
        <circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d={MARKS[props.tone]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {props.children}
    </span>
  );
}
