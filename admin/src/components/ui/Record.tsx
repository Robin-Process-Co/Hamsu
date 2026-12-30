import { useId, type ReactNode } from "react";
import styles from "./Record.module.css";

/** The facts and sections of one record. The layout follows the room the page has. */
export function Record(props: { children: ReactNode }) {
  return (
    <div className={styles.frame}>
      <div className={styles.record}>{props.children}</div>
    </div>
  );
}

/** A record whose sections are tabs: the summary, the row of tabs and the open section under each other. */
export function TabbedRecord(props: { children: ReactNode }) {
  return <div className={styles.tabbed}>{props.children}</div>;
}

/** A list and, beside it where there is room, the form that adds to it. */
export function Split(props: { children: ReactNode; form: ReactNode; formTitle: string }) {
  const id = useId();
  return (
    <div className={styles.frame}>
      <div className={styles.split}>
        <div>{props.children}</div>
        <section className={styles.form} aria-labelledby={id}>
          <h2 id={id} className={styles.heading}>{props.formTitle}</h2>
          {props.form}
        </section>
      </div>
    </div>
  );
}

/** Sections of a settings page, no wider than their fields need. */
export function Settings(props: { children: ReactNode }) {
  return <div className={styles.narrow}>{props.children}</div>;
}

/** Label and value pairs. `summary` is the strip on top of a record that names what it is. */
export function Facts(props: { summary?: boolean; children: ReactNode }) {
  return <dl className={props.summary ? `${styles.facts} ${styles.summary}` : styles.facts}>{props.children}</dl>;
}

/** `code` is for an identifier, address or number: left to right, and kept on one line where it fits. */
export function Fact(props: { label: string; code?: "short" | "long"; children: ReactNode }) {
  return (
    <div className={props.code === "long" ? styles.long : undefined}>
      <dt>{props.label}</dt>
      <dd>{props.code ? <bdi dir="ltr" className={props.code === "long" ? styles.code : undefined}>{props.children}</bdi> : props.children}</dd>
    </div>
  );
}

export function RecordSection(props: { title: string; note?: string; children?: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} className={styles.heading}>{props.title}</h2>
      {props.children}
      {props.note ? <p className={styles.note}>{props.note}</p> : null}
    </section>
  );
}

/** What is recorded, one entry a line with its state at the end; or the sentence that says nothing is. */
export function Entries(props: { empty: string; items: Array<{ key: string; name: ReactNode; state: ReactNode }> }) {
  if (props.items.length === 0) return <p className={styles.note}>{props.empty}</p>;
  return (
    <ul className={styles.entries}>
      {props.items.map((item) => (
        <li key={item.key}>
          <span>{item.name}</span>
          <span>{item.state}</span>
        </li>
      ))}
    </ul>
  );
}

/** A record that opens in place: its name and state are always in sight, the rest follows on request. */
export function Openable(props: { name: ReactNode; sub?: ReactNode; state?: ReactNode; open?: boolean; onToggle?: (open: boolean) => void; children: ReactNode }) {
  return (
    <details className={styles.openable} open={props.open} onToggle={(event) => props.onToggle?.(event.currentTarget.open)}>
      <summary>
        <span className={styles.openName}>
          {props.name}
          {props.sub ? <span className={styles.openSub}>{props.sub}</span> : null}
        </span>
        {props.state}
      </summary>
      <div className={styles.openBody}>{props.children}</div>
    </details>
  );
}
