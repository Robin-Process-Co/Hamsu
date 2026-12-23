import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { IconChevronForward, IconSearch } from "@/components/icons/MaterialIcon";
import { searchDestinations, type NavGroupView } from "@/lib/navigation/registry";
import { NAV_ICONS } from "./navIcons";
import { useFocusTrap } from "./useFocusTrap";
import styles from "./shell.module.css";

type CommandSearchProps = {
  open: boolean;
  groups: NavGroupView[];
  onClose: () => void;
  onSelect: (href: string) => void;
};

/**
 * Ctrl/Cmd+K destination search. It searches only the filtered navigation the user already
 * has, never records or server data, so it cannot reveal anything the sidebar does not.
 */
export function CommandSearch({ open, groups, onClose, onSelect }: CommandSearchProps) {
  const { t } = useTranslation(["navigation"]);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const close = useCallback(() => {
    setQuery("");
    setIndex(0);
    onClose();
  }, [onClose]);
  useFocusTrap(panelRef, open, close, inputRef);

  const label = useCallback((key: string) => t(`navigation:${key}`), [t]);
  const results = useMemo(() => searchDestinations(groups, query, label), [groups, query, label]);
  const active = Math.min(index, Math.max(results.length - 1, 0));

  if (!open) return null;

  function choose(href: string | null) {
    if (!href) return;
    close();
    onSelect(href);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(results[active]?.href ?? null);
    }
  }

  return (
    <div className={styles.searchLayer}>
      <button type="button" className={styles.drawerBackdrop} tabIndex={-1} aria-label={t("navigation:search.close")} onClick={close} />
      <div ref={panelRef} className={styles.searchPanel} role="dialog" aria-modal="true" aria-labelledby={`${listId}-title`}>
        <h2 id={`${listId}-title`} className="visually-hidden">{t("navigation:search.title")}</h2>
        <div className={styles.searchField}>
          <IconSearch decorative />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results[active] ? `${listId}-${results[active].id}` : undefined}
            placeholder={t("navigation:search.placeholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd className={styles.kbd}>Esc</kbd>
        </div>
        <ul id={listId} role="listbox" className={styles.searchResults} aria-label={t("navigation:search.results")}>
          {results.map((item, i) => {
            const Icon = NAV_ICONS[item.icon];
            return (
              <li
                key={item.id}
                id={`${listId}-${item.id}`}
                role="option"
                aria-selected={i === active}
                className={`${styles.searchOption} ${i === active ? styles.searchOptionActive : ""}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(item.href)}
              >
                <Icon decorative />
                <span>{label(item.labelKey)}</span>
                <IconChevronForward decorative className={styles.searchChevron} />
              </li>
            );
          })}
        </ul>
        {results.length === 0 ? <p className={styles.searchEmpty} role="status">{t("navigation:search.empty")}</p> : null}
        <p className={styles.searchHint}>{t("navigation:search.hint")}</p>
      </div>
    </div>
  );
}
