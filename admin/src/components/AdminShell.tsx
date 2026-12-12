import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./AdminShell.module.css";

export function AdminShell(props: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-label="Admin navigation">
        <div className={styles.brand}>Hamsu Admin</div>
        <nav className={styles.nav}>
          <Link href="/">Overview</Link>
          <Link href="/login">Sign in</Link>
          <Link href="/support/tickets">Identity discrepancies</Link>
          <Link href="/support/non-iranian-identity">Non-Iranian identity</Link>
          <Link href="/support/deactivate-incomplete">Incomplete registration (unavailable)</Link>
        </nav>
        <p className={styles.planeNote}>Separate Admin IdP plane (D-054–D-055)</p>
      </aside>
      <main className={styles.main}>
        <h1 className={styles.title}>{props.title}</h1>
        {props.children}
      </main>
    </div>
  );
}
