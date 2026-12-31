import Head from "next/head";
import Link from "next/link";
import { AdminShell } from "../../../components/AdminShell";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { PRIVACY_STATUS_LABELS, PRIVACY_STATUS_TONES, PRIVACY_TYPE_LABELS, parsePrivacyList } from "../../../lib/privacy-request-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { usePageTab } from "../../../lib/use-page-tab";

const TITLE = "درخواست‌های حریم خصوصی";
const STATES = ["open", "closed"] as const;
const LABELS = { open: "منتظر پاسخ", closed: "بسته‌شده" };
const WORDS = { forbidden: "این بخش فقط برای مدیر ارشد است.", missing: "فهرست پیدا نشد." };

function Requests(props: { state: (typeof STATES)[number] }) {
  const closed = props.state === "closed";
  const { data, failed, load } = useAdminRead(`/api/privacy-requests${closed ? "?state=closed" : ""}`, parsePrivacyList, WORDS);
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
            <table className={records.table} role="table" aria-label={`${TITLE}، ${LABELS[props.state]}`}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">درخواست</th>
                  <th role="columnheader" scope="col">شمارهٔ پیگیری</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">زمان ثبت</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.requests.map((request) => (
                  <tr key={request.id} role="row" className={records.row}>
                    <td role="cell"><Link className={records.name} href={`/identity/privacy-requests/${request.id}`}>{PRIVACY_TYPE_LABELS[request.type]}</Link></td>
                    <td role="cell"><span className={records.phoneLabel}>شمارهٔ پیگیری: </span><bdi dir="ltr">{request.reference}</bdi></td>
                    <td role="cell"><Status tone={PRIVACY_STATUS_TONES[request.status]}>{PRIVACY_STATUS_LABELS[request.status]}</Status></td>
                    <td role="cell"><span className={records.phoneLabel}>زمان ثبت: </span>{formatAdminDateTime(request.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Lists() {
  const [state, setState] = usePageTab(STATES, "open");
  return (
    <>
      <Tabs items={STATES.map((id) => ({ id, label: LABELS[id] }))} value={state} onChange={setState} label={TITLE} idBase="privacy" />
      {STATES.map((id) => <TabPanel key={id} idBase="privacy" id={id} active={state === id} lazy><Requests state={id} /></TabPanel>)}
    </>
  );
}

/** Requests of people about their own data (D-350). The service checks the authority itself. */
export default function PrivacyRequestsPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="آنچه کاربران دربارهٔ اطلاعات خودشان خواسته‌اند.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{WORDS.forbidden}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <Lists /> : null}
      </AdminShell>
    </>
  );
}
