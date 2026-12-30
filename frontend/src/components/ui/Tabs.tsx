import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { nextTabIndex, tabIds } from "../../lib/ui/tabs";
import styles from "./Tabs.module.css";

export type TabItem<T extends string> = {
  id: T;
  label: string;
  /** Factual count from the data source, never an estimate. */
  count?: string | null;
  /** The tab holds a field that failed validation; the label must say so for screen readers. */
  invalidLabel?: string | null;
  /** The tab holds typed text that was not sent, in words. */
  editedLabel?: string | null;
  /** What in this tab needs attention, in words. The count, or a mark where there is none, says so by colour too. */
  attention?: string | null;
  /** Why the tab cannot be opened now. The tab stays in the row and says so. */
  disabledReason?: string | null;
};

/**
 * Peer-view tabs (WAI-ARIA tabs, automatic activation). Commands stay buttons, navigation stays
 * links and sequences use a step indicator. Arrows follow the document direction; Home and End
 * jump to the ends; only the selected tab is in the Tab order. Labels arrive translated.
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
    const rtl = list ? getComputedStyle(list).direction === "rtl" : document.documentElement.dir === "rtl";
    const next = nextTabIndex(event.key, index, props.items.length, rtl, (i) => !props.items[i]?.disabledReason);
    if (next === null) return;
    event.preventDefault();
    const target = props.items[next];
    if (!target) return;
    props.onChange(target.id);
    document.getElementById(tabIds(props.idBase, target.id).tab)?.focus();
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
            title={item.disabledReason ?? undefined}
            tabIndex={selected ? 0 : -1}
            data-invalid={item.invalidLabel ? "true" : undefined}
            onClick={() => (item.disabledReason ? undefined : props.onChange(item.id))}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            <span>{item.label}</span>
            {item.count ? <span className={styles.count} data-tone={item.attention ? "attention" : undefined}>{item.count}</span> : null}
            {item.invalidLabel ? (
              <span className={styles.marker} data-tone="error">
                <span aria-hidden="true">!</span>
                <span className="visually-hidden">{item.invalidLabel}</span>
              </span>
            ) : item.editedLabel ? (
              <span className={styles.marker} data-tone="edited">
                <span aria-hidden="true" className={styles.dot} />
                <span className="visually-hidden">{item.editedLabel}</span>
              </span>
            ) : item.attention && !item.count ? (
              <span className={styles.marker} data-tone="attention" aria-hidden="true">!</span>
            ) : null}
            {item.attention ? <span className="visually-hidden">{item.attention}</span> : null}
            {item.disabledReason ? <span className="visually-hidden">{" "}{item.disabledReason}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Panel for one tab; stays mounted while hidden so edits survive switching tabs. `lazy` is for a
 * panel that reads much data: its content is built when the tab is first opened, and stays then.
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
      className={[styles.panel, props.className ?? ""].filter(Boolean).join(" ")}
    >
      {props.lazy && !opened && !props.active ? null : props.children}
    </div>
  );
}
