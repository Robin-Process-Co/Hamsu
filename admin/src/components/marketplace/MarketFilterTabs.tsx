import { useRef, type KeyboardEvent } from "react";
import styles from "./marketplace.module.css";

type Option = { value: string; label: string };

type Props = {
  /** Names the set of views for assistive technology. */
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  /** Id of the region the tabs switch, which must carry role="tabpanel". */
  panelId: string;
  idPrefix: string;
};

/**
 * Views of one list as tabs: one tab stop, arrow keys move between tabs, Home and End jump
 * to the ends, and the selected tab names the list below it.
 */
export function MarketFilterTabs({ label, options, value, onChange, panelId, idPrefix }: Props) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(0, options.findIndex((option) => option.value === value));

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    let next = selected;
    if (event.key === forward) next = (selected + 1) % options.length;
    else if (event.key === backward) next = (selected - 1 + options.length) % options.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = options.length - 1;
    else return;
    event.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div className={styles.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option, index) => (
        <button
          key={option.value || "all"}
          ref={(node) => { refs.current[index] = node; }}
          id={`${idPrefix}-${option.value || "all"}`}
          type="button"
          role="tab"
          className={styles.tab}
          aria-selected={index === selected}
          aria-controls={panelId}
          tabIndex={index === selected ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Id of the tab that currently names the panel. */
export function selectedTabId(idPrefix: string, options: readonly Option[], value: string): string {
  const found = options.find((option) => option.value === value) ?? options[0];
  return `${idPrefix}-${found.value || "all"}`;
}
