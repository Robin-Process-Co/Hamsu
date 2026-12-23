import { useState } from "react";
import { marketNumber } from "../../lib/market-admin-labels";
import { Button } from "../ui/Button";
import styles from "./marketplace.module.css";

/**
 * Phone-only "more" control for a table row shown as a card. Cells marked `extra` stay in the
 * table on wide screens and are folded on a phone until the row is opened.
 */
export function useRowDetails(): { isOpen: (id: string) => boolean; toggle: (id: string) => void } {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  return {
    isOpen: (id) => open.has(id),
    toggle: (id) =>
      setOpen((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
  };
}

export function RowToggleCell(props: { open: boolean; onToggle: () => void; subject: string }) {
  return (
    <td role="cell" className={styles.toggleCell}>
      <button type="button" className={styles.textButton} aria-expanded={props.open} onClick={props.onToggle}>
        {props.open ? "جزئیات کمتر" : "جزئیات بیشتر"}
        <span className={styles.srOnly}> {props.subject}</span>
      </button>
    </td>
  );
}

/** Client-side pages over rows that are already loaded. */
export function usePaged<T>(rows: readonly T[], size: number): { page: T[]; index: number; pages: number; go: (index: number) => void } {
  const [raw, setRaw] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const index = Math.min(raw, pages - 1);
  return { page: rows.slice(index * size, index * size + size), index, pages, go: setRaw };
}

export function Pager(props: { index: number; pages: number; total: number; go: (index: number) => void; label: string }) {
  if (props.pages <= 1) return null;
  return (
    <nav className={styles.pager} aria-label={props.label}>
      <span className={styles.muted} role="status">
        صفحه‌ی {marketNumber(props.index + 1)} از {marketNumber(props.pages)} · {marketNumber(props.total)} ردیف
      </span>
      <div className={styles.actions} style={{ marginBlockStart: 0 }}>
        <Button variant="secondary" disabled={props.index === 0} onClick={() => props.go(props.index - 1)}>قبلی</Button>
        <Button variant="secondary" disabled={props.index >= props.pages - 1} onClick={() => props.go(props.index + 1)}>بعدی</Button>
      </div>
    </nav>
  );
}
