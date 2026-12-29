/**
 * The shell of a live communications page: the Admin session, the operator's keys and one read of
 * the page's data. A failed read is never shown as an empty list.
 */
import Head from "next/head";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useAdminAccess } from "../../lib/use-admin-access";
import { AdminShell } from "../AdminShell";
import { Button } from "../ui/Button";
import { StatusBanner } from "../ui/StatusBanner";
import { Gate, type Can } from "./kit";
import styles from "./comms.module.css";

export function CommunicationsPage<T>({ title, support, permission, load, children }: {
  title: string; support: string; permission: string;
  /** Must be stable between renders. */
  load: () => Promise<T>;
  children: (data: T, can: Can, reload: () => Promise<void>) => ReactNode;
}) {
  const { phase, permissions, retry, recheck } = useAdminAccess();
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const can: Can = (key) => permissions.includes(key);
  const allowed = phase === "ready" && can(permission);
  // A failed re-read is reported apart from the command before it.
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setFailed(false);
    } catch {
      setFailed(true);
      // An ended session is found here and leads to the sign-in page.
      recheck();
    }
  }, [load, recheck]);

  useEffect(() => {
    if (allowed) void reload();
  }, [allowed, reload]);

  const loading = <p role="status">در حال بارگذاری…</p>;
  return (
    <AdminShell title={title} support={support}>
      <Head><title>{title}</title></Head>
      {phase === "error" ? (
        <div className={styles.stack}>
          <StatusBanner tone="error">دسترسی حساب خوانده نشد.</StatusBanner>
          <div><Button variant="secondary" onClick={retry}>تلاش دوباره</Button></div>
        </div>
      ) : phase !== "ready" ? loading : (
        <Gate allowed={allowed} permission={permission}>
          <div className={styles.stack}>
            {failed ? <StatusBanner tone="error">سرویس ارتباطات پاسخ نداد. اطلاعات خوانده نشد.</StatusBanner> : null}
            {failed && data === null ? <div><Button variant="secondary" onClick={() => void reload()}>تلاش دوباره</Button></div> : null}
            {data === null ? (failed ? null : loading) : children(data, can, reload)}
          </div>
        </Gate>
      )}
    </AdminShell>
  );
}
