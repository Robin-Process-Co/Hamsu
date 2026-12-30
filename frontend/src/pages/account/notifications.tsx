import Head from "next/head";
import type { GetStaticProps } from "next";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { NotificationCenter } from "@/components/communications/NotificationCenter";
import { Alert } from "@/components/ui/Alert";
import { useHoldRefresh } from "@/lib/auth/sessionHold";
import { latestRead } from "@/lib/market/useLoad";
import {
  fetchInbox, fetchUnreadCount, InboxError, markAllRead, markRead, type InboxItem,
} from "@/lib/communications/notifications";
import styles from "@/components/communications/comms.module.css";

/**
 * M08 notification center. Every fact is the service's, the unread number included. It has no menu
 * entry while the center is switched off (main-menu.md: M08 deferred).
 */
export default function NotificationsPage() {
  const { t } = useTranslation(["communications", "common"]);
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "off">("loading");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [run] = useState(latestRead);
  const [busy, setBusy] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // A further page belongs to the load it was asked under, and only one is read at a time.
  const generation = useRef(0);
  const readingMore = useRef(false);

  const load = useCallback(
    () => run(async (isLatest) => {
      generation.current += 1;
      readingMore.current = false;
      setCursor(null);
      setMoreFailed(false);
      setBusy(true);
      // A filter change keeps the tabs, and their focus, on screen.
      setState((shown) => (shown === "ready" ? shown : "loading"));
      try {
        const [page, count] = await Promise.all([fetchInbox(filter === "unread", null), fetchUnreadCount()]);
        if (!isLatest()) return false;
        setItems(page.items);
        setCursor(page.nextCursor);
        setUnread(count);
        setState("ready");
        setBusy(false);
        return true;
      } catch (err) {
        if (!isLatest()) return false;
        setState(err instanceof InboxError && err.failure === "off" ? "off" : "error");
        setBusy(false);
        return false;
      }
    }),
    [filter, run],
  );

  useHoldRefresh(load);
  useEffect(() => {
    void load();
  }, [load]);

  async function more() {
    if (!cursor || readingMore.current) return;
    readingMore.current = true;
    const asked = generation.current;
    setMoreFailed(false);
    try {
      const page = await fetchInbox(filter === "unread", cursor);
      if (asked !== generation.current) return;
      setItems((held) => [...held, ...page.items]);
      setCursor(page.nextCursor);
    } catch {
      // The items already shown are still right: they stay, and the page can be asked again.
      if (asked === generation.current) setMoreFailed(true);
    } finally {
      if (asked === generation.current) readingMore.current = false;
    }
  }

  async function onRead(id: string) {
    setUnconfirmed(false);
    try {
      await markRead(id);
    } catch {
      setUnconfirmed(true);
      return;
    }
    setItems((held) => held.map((i) => (i.id === id ? { ...i, readAt: i.readAt ?? new Date().toISOString() } : i)));
    // Marking is confirmed; a number that cannot be read is unknown, not a failed marking.
    setUnread(await fetchUnreadCount().catch(() => null));
  }

  async function onReadAll() {
    setUnconfirmed(false);
    try {
      await markAllRead();
    } catch {
      setUnconfirmed(true);
    }
    await load();
  }

  return (
    <>
      <Head>
        <title>{`${t("communications:notifications.title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("communications:notifications.title")}>
        <main>
          {state === "off" ? (
            <div className={styles.page}>
              <header className={styles.header}>
                <h2>{t("communications:notifications.title")}</h2>
              </header>
              <p className={`${styles.card} ${styles.muted}`}>{t("communications:notifications.off")}</p>
            </div>
          ) : (
            <>
              {unconfirmed ? <Alert tone="error">{t("communications:notifications.unconfirmed")}</Alert> : null}
              {moreFailed ? <Alert tone="error">{t("communications:notifications.moreFailed")}</Alert> : null}
              <NotificationCenter
                items={items.map((i) => ({
                  id: i.id, title: i.subject ?? t("communications:notifications.title"), body: i.body,
                  createdAt: i.createdAt, read: i.readAt !== null,
                  // Identity notices carry no details: they are shown on the verification page.
                  ...(i.eventType?.startsWith("identity.")
                    ? { action: { label: t("communications:notifications.openVerification"), open: () => void router.push("/verification") } }
                    : {}),
                }))}
                busy={busy}
                state={state} unreadCount={unread} filter={filter} onFilter={setFilter}
                onMore={cursor ? () => void more() : undefined}
                onRead={(id) => void onRead(id)} onReadAll={() => void onReadAll()} onRetry={() => void load()}
              />
            </>
          )}
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "communications", "dashboard", "navigation"])),
  },
});
