import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { nextTabIndex, tabIds } from "../../lib/admin-tabs";
import styles from "./Tabs.module.css";

export type TabItem<T extends string> = {
  id: T;
  label: string;
  /** Optional factual count shown after the label (never an estimate). */
  count?: number | null;
  /** The tab holds a field that failed validation. */
  invalid?: boolean;
  /** The tab holds unsaved edits. */
  edited?: boolean;
};

/**
 * Peer-view tabs (WAI-ARIA tabs pattern, automatic activation). Use for switching related sections
 * of one page only: commands stay buttons, navigation stays links, sequences use a stepper.
 * Arrow keys follow the visual direction, Home and End jump to the ends, and only the selected
 * tab is in the Tab order.
 */
export function Tabs<T extends string>(props: {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  idBase: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  // On narrow screens the tab row scrolls; keep the selected tab fully visible.
  useEffect(() => {
    // Scroll only the tab row, never the page.
    const list = listRef.current;
    const selected = document.getElementById(tabIds(props.idBase, props.value).tab);
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
    const row = list.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    const margin = 16;
    if (tab.left < row.left) list.scrollBy({ left: tab.left - row.left - margin });
    else if (tab.right > row.right) list.scrollBy({ left: tab.right - row.right + margin });
  }, [props.idBase, props.value]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const list = listRef.current;
    const rtl = list ? getComputedStyle(list).direction === "rtl" : true;
    const next = nextTabIndex(event.key, index, props.items.length, rtl);
    if (next === null) return;
    event.preventDefault();
    const target = props.items[next];
    if (!target) return;
    props.onChange(target.id);
    list?.querySelector<HTMLButtonElement>(`#${CSS.escape(tabIds(props.idBase, target.id).tab)}`)?.focus();
  }

  return (
    <div ref={listRef} className={styles.list} role="tablist" aria-label={props.label}>
      {props.items.map((item, index) => {
        const ids = tabIds(props.idBase, item.id);
        const selected = item.id === props.value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={ids.tab}
            className={styles.tab}
            aria-selected={selected}
            aria-controls={ids.panel}
            tabIndex={selected ? 0 : -1}
            data-invalid={item.invalid ? "true" : undefined}
            onClick={() => props.onChange(item.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <span>{item.label}</span>
            {item.count != null ? (
              <span className={styles.count}>{item.count.toLocaleString("fa-IR")}</span>
            ) : null}
            {item.invalid ? (
              <span className={styles.marker} data-tone="error">
                <span aria-hidden="true">!</span>
                <span className="visually-hidden">، دارای خطا</span>
              </span>
            ) : item.edited ? (
              <span className={styles.marker} data-tone="edited">
                <span aria-hidden="true">•</span>
                <span className="visually-hidden">، تغییر ذخیره‌نشده</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Panel for one tab. Panels stay mounted while hidden so edits survive switching and a failing
 * field can be focused even when its tab was not open.
 */
export function TabPanel(props: { idBase: string; id: string; active: boolean; children: ReactNode; className?: string }) {
  const ids = tabIds(props.idBase, props.id);
  return (
    <div
      role="tabpanel"
      id={ids.panel}
      aria-labelledby={ids.tab}
      hidden={!props.active}
      tabIndex={0}
      className={[styles.panel, props.className || ""].filter(Boolean).join(" ")}
    >
      {props.children}
    </div>
  );
}
