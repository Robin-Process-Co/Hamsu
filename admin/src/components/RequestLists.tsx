import Head from "next/head";
import Link from "next/link";
import { formatAdminDateTime } from "../lib/admin-date";
import { useAdminAccess } from "../lib/use-admin-access";
import { useAdminRead } from "../lib/use-admin-read";
import { usePageTab } from "../lib/use-page-tab";
import { AdminShell } from "./AdminShell";
import styles from "./legal/legal.module.css";
import { Button } from "./ui/Button";
import records from "./ui/Records.module.css";
import { Status, type StatusTone } from "./ui/Status";
import { StatusBanner } from "./ui/StatusBanner";
import { TabPanel, Tabs } from "./ui/Tabs";

type Row = { id: string; reference: string; status: string; createdAt: string };
/** One kind of request. It must keep its identity between renders. */
export type RequestKind<T extends Row> = {
  title: string; support: string; idBase: string;
  /** Address of the list in the panel's API, and of the pages. */
  api: string; page: string;
  parse: (body: unknown) => { total: number; requests: T[] } | null;
  nameOf: (row: T) => string;
  labels: Record<T["status"], string>; tones: Record<T["status"], StatusTone>;
};

const STATES = ["open", "closed"] as const;
const LABELS = { open: "منتظر پاسخ", closed: "بسته‌شده" };
/** Stands for the records of a page that is held without a session because of typed text. */
export const SIGNED_OUT_NOTE = "این اطلاعات پس از ورود دوباره نمایش داده می‌شود.";
export const SUPER_ADMIN_ONLY = "این بخش فقط برای مدیر ارشد است.";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "فهرست پیدا نشد." };

function Requests<T extends Row>({ kind, state }: { kind: RequestKind<T>; state: (typeof STATES)[number] }) {
  const closed = state === "closed";
  const { data, failed, load } = useAdminRead(`${kind.api}${closed ? "?state=closed" : ""}`, kind.parse, WORDS);
  return (
    <div className={styles.stack}>
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید از خواندن قبلی است." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data?.requests.length === 0 ? <p>{closed ? "هنوز درخواستی بسته نشده است." : "درخواستی منتظر پاسخ نیست."}</p> : null}
      {data && data.requests.length > 0 ? (
        <>
          {data.total > data.requests.length ? (
            <p>{data.requests.length.toLocaleString("fa-IR")} درخواست {closed ? "تازه‌تر" : "قدیمی‌تر"} از {data.total.toLocaleString("fa-IR")} درخواست نشان داده شده است.</p>
          ) : null}
          <div className={records.wrap}>
            <table className={records.table} role="table" aria-label={`${kind.title}، ${LABELS[state]}`}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">درخواست</th>
                  <th role="columnheader" scope="col">شمارهٔ پیگیری</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">زمان ثبت</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.requests.map((request) => {
                  const status = request.status as T["status"];
                  return (
                    <tr key={request.id} role="row" className={records.row}>
                      <td role="cell"><Link className={records.name} href={`${kind.page}/${request.id}`}>{kind.nameOf(request)}</Link></td>
                      <td role="cell"><span className={records.phoneLabel}>شمارهٔ پیگیری: </span><bdi dir="ltr">{request.reference}</bdi></td>
                      <td role="cell"><Status tone={kind.tones[status]}>{kind.labels[status]}</Status></td>
                      <td role="cell"><span className={records.phoneLabel}>زمان ثبت: </span>{formatAdminDateTime(request.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Lists<T extends Row>({ kind }: { kind: RequestKind<T> }) {
  const [state, setState] = usePageTab(STATES, "open");
  return (
    <>
      <Tabs items={STATES.map((id) => ({ id, label: LABELS[id] }))} value={state} onChange={setState} label={kind.title} idBase={kind.idBase} />
      {STATES.map((id) => <TabPanel key={id} idBase={kind.idBase} id={id} active={state === id} lazy><Requests kind={kind} state={id} /></TabPanel>)}
    </>
  );
}

/** The requests that people sent and the Super Admin decides, waiting and closed. The service checks the authority itself. */
export function RequestListPage<T extends Row>({ kind }: { kind: RequestKind<T> }) {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${kind.title} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={kind.title} support={kind.support}>
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <Lists kind={kind} /> : null}
      </AdminShell>
    </>
  );
}
