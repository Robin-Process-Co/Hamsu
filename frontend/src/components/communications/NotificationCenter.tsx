/**
 * Notification center (M08) presentation. The list, read state and commands arrive as props,
 * so the same view serves the session-scoped API and the synthetic review.
 */
import { useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TabPanel, Tabs } from "@/components/ui/Tabs";
import { formatMoment, type ViewState } from "./shared";
import styles from "./comms.module.css";

export type NotificationItem = {
  id: string; title: string; body: string; createdAt: string; read: boolean;
  /** Present only when the caller has a destination this account may open. */
  action?: { label: string; open: () => void };
};

export function NotificationCenter({ items, state, onRead, onReadAll, onRetry }: {
  items: NotificationItem[]; state: ViewState;
  onRead: (id: string) => void; onReadAll: () => void; onRetry: () => void;
}) {
  const { t, i18n } = useTranslation("communications");
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const unread = items.filter((i) => !i.read).length;
  const shown = filter === "all" ? items : items.filter((i) => !i.read || i.id === openId);
  const count = (n: number) => n.toLocaleString(i18n.language === "en" ? "en-US" : "fa-IR");

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t("notifications.title")}</h1>
        {unread ? <Button variant="tertiary" onClick={onReadAll}>{t("notifications.readAll")}</Button> : null}
      </header>
      {state === "loading" ? <p className={styles.muted} role="status">{t("loading")}</p> : null}
      {state === "error" ? (
        <Alert tone="error" title={t("errorTitle")}><p>{t("errorBody")}</p><Button variant="tertiary" onClick={onRetry}>{t("retry")}</Button></Alert>
      ) : null}
      {state === "ready" ? (
        <>
          <Tabs label={t("notifications.filter")} idBase="notifications" value={filter} onChange={setFilter}
            items={[{ id: "all", label: t("notifications.all"), count: count(items.length) }, { id: "unread", label: t("notifications.unread"), count: count(unread) }]} />
          <TabPanel idBase="notifications" id={filter} active>
            {shown.length ? (
              <ul className={styles.list}>
                {shown.map((item) => {
                  const expanded = openId === item.id;
                  return (
                    <li key={item.id}>
                      <button type="button" className={styles.item} data-unread={!item.read} aria-expanded={expanded}
                        onClick={() => { setOpenId(expanded ? null : item.id); if (!item.read) onRead(item.id); }}>
                        <span className={styles.dot} aria-hidden="true" />
                        <span className={styles.copy}>
                          <span className={styles.title}>{item.title}</span>
                          <span className={styles.meta}>{formatMoment(item.createdAt, i18n.language)}{item.read ? "" : ` · ${t("notifications.new")}`}</span>
                        </span>
                      </button>
                      {expanded ? (
                        <div className={styles.detail}>
                          <p dir="auto">{item.body}</p>
                          {item.action ? <Button variant="tertiary" onClick={item.action.open}>{item.action.label}</Button> : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={`${styles.card} ${styles.muted}`}>{t(filter === "unread" ? "notifications.noUnread" : "notifications.empty")}</p>
            )}
          </TabPanel>
        </>
      ) : null}
    </div>
  );
}
