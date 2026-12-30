import { createContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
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
  /** What in this tab needs attention, in words. The count, or a mark where there is none, says so by colour too. */
  attention?: string;
  /** Why the tab cannot be opened now. The tab stays in the row and says so. */
  disabledReason?: string;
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

  // On narrow screens the tab row scrolls; keep the selected tab and the first words of its neighbours in view.
  useEffect(() => {
    // Scroll only the tab row, never the page.
    const list = listRef.current;
    const selected = document.getElementById(tabIds(props.idBase, props.value).tab);
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
    const row = list.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    // Wider than the padding of a tab: with less, only the empty edge of the next tab shows, and the row looks complete.
    // Beside a wide tab both neighbours get an equal part of what is left.
    const peek = Math.min(56, Math.max(16, (row.width - tab.width) / 2));
    if (tab.left - peek < row.left) list.scrollBy({ left: tab.left - row.left - peek });
    else if (tab.right + peek > row.right) list.scrollBy({ left: tab.right - row.right + peek });
  }, [props.idBase, props.value, props.items.length]);

  // A row that goes on beyond an edge fades there: a cut between two tabs would look like the end.
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const mark = () => {
      const row = list.getBoundingClientRect();
      const first = list.firstElementChild?.getBoundingClientRect();
      const last = list.lastElementChild?.getBoundingClientRect();
      if (!first || !last) return;
      list.toggleAttribute("data-more-left", Math.min(first.left, last.left) < row.left - 1);
      list.toggleAttribute("data-more-right", Math.max(first.right, last.right) > row.right + 1);
    };
    const observer = new ResizeObserver(mark);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    list.addEventListener("scroll", mark, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", mark);
    };
  }, [props.items.length]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const list = listRef.current;
    const rtl = list ? getComputedStyle(list).direction === "rtl" : true;
    const next = nextTabIndex(event.key, index, props.items.length, rtl, (i) => !props.items[i]?.disabledReason);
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
            aria-disabled={item.disabledReason ? true : undefined}
            title={item.disabledReason}
            tabIndex={selected ? 0 : -1}
            data-invalid={item.invalid ? "true" : undefined}
            onClick={() => (item.disabledReason ? undefined : props.onChange(item.id))}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <span>{item.label}</span>
            {item.count != null ? (
              <span className={styles.count} data-tone={item.attention ? "attention" : undefined}>{item.count.toLocaleString("fa-IR")}</span>
            ) : null}
            {item.invalid ? (
              <span className={styles.marker} data-tone="error">
                <span aria-hidden="true">!</span>
                <span className="visually-hidden">، دارای خطا</span>
              </span>
            ) : item.edited ? (
              <span className={styles.marker} data-tone="edited">
                <span aria-hidden="true" className={styles.dot} />
                <span className="visually-hidden">، تغییر ذخیره‌نشده</span>
              </span>
            ) : item.attention && item.count == null ? (
              <span className={styles.marker} data-tone="attention" aria-hidden="true">!</span>
            ) : null}
            {item.attention ? <span className="visually-hidden">، {item.attention}</span> : null}
            {item.disabledReason ? <span className="visually-hidden">، {item.disabledReason}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** False inside a panel whose tab is not open. A panel stays mounted, so what must not outlast a look reads this. */
export const TabOpen = createContext(true);

/**
 * Panel for one tab. Panels stay mounted while hidden so edits survive switching and a failing
 * field can be focused even when its tab was not open. `lazy` is for a panel that reads much data:
 * its content is built when the tab is first opened, and stays from then on.
 */
export function TabPanel(props: { idBase: string; id: string; active: boolean; lazy?: boolean; children: ReactNode; className?: string }) {
  const [opened, setOpened] = useState(props.active);
  if (props.active && !opened) setOpened(true);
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
      <TabOpen.Provider value={props.active}>{props.lazy && !opened && !props.active ? null : props.children}</TabOpen.Provider>
    </div>
  );
}
