import type { ReactNode } from "react";
import styles from "./Panel.module.css";

export function Panel(props: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={[styles.panel, props.className || ""].filter(Boolean).join(" ")}>
      {props.title ? <h2 className={styles.title}>{props.title}</h2> : null}
      {props.children}
    </section>
  );
}

export const panelStyles = styles;
