import Head from "next/head";
import Link from "next/link";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { EndTestTexts } from "../../../components/legal/EndTestTexts";
import styles from "../../../components/legal/legal.module.css";
import { useLegalRead } from "../../../components/legal/use-legal";
import { Button } from "../../../components/ui/Button";
import { Entries, RecordSection } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { formatAdminDate } from "../../../lib/admin-date";
import {
  DRAFT_LABELS, KIND_LABELS, TEST_TEXT_NOTE, faNumber, forceState, isConsentKind, isTestKind, parseList, parseReport, type LegalDocument, type VersionRef,
} from "../../../lib/legal-document-view";

const TITLE = "متن‌های حقوقی";
const versionText = (ref: VersionRef) => `نسخهٔ ${faNumber(ref.version)}، از ${formatAdminDate(ref.validFrom)}`;

function Acceptance() {
  const { data, failed, load } = useLegalRead("/acceptance-report", parseReport);
  return (
    <RecordSection title="پذیرش کاربران" note="فقط شمار حساب‌های فعال است و نام کسی نشان داده نمی‌شود.">
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data ? (
        <Entries
          empty="تا شرایط استفاده و سیاست حریم خصوصی هر دو اجرا نشوند، پذیرشی شمرده نمی‌شود."
          items={data.map((entry) => ({
            key: entry.kind,
            name: <>{KIND_LABELS[entry.kind]}، نسخهٔ {faNumber(entry.version)}</>,
            state: <>{entry.accepted.toLocaleString("fa-IR")} از {entry.accounts.toLocaleString("fa-IR")} حساب پذیرفته‌اند؛ {entry.waiting.toLocaleString("fa-IR")} حساب مانده است</>,
          }))}
        />
      ) : null}
    </RecordSection>
  );
}

function DocumentTable({ label, documents }: { label: string; documents: LegalDocument[] }) {
  return (
    <div className={records.wrap}>
      <table className={records.table} role="table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">متن</th>
            <th role="columnheader" scope="col">نسخهٔ کنونی</th>
            <th role="columnheader" scope="col">نسخهٔ بعدی</th>
            <th role="columnheader" scope="col">پیش‌نویس</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {documents.map((document) => {
            const state = forceState(document);
            return (
              <tr key={document.kind} role="row" className={records.row}>
                <td role="cell"><Link className={records.name} href={`/system/legal-documents/${document.kind}`}>{KIND_LABELS[document.kind]}</Link></td>
                <td role="cell">
                  <span className={records.phoneLabel}>نسخهٔ کنونی: </span>
                  <Status tone={state.tone}>{state.label}</Status>
                  {document.current ? <span className={records.sub}>{versionText(document.current)}</span> : null}
                </td>
                <td role="cell"><span className={records.phoneLabel}>نسخهٔ بعدی: </span>{document.next ? versionText(document.next) : "ندارد"}</td>
                <td role="cell"><span className={records.phoneLabel}>پیش‌نویس: </span>{document.draft ? DRAFT_LABELS[document.draft.status] : "ندارد"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Documents() {
  const { data, failed, load } = useLegalRead("", parseList);
  const [done, setDone] = useState<string | null>(null);
  const tests = data?.documents.filter((document) => isTestKind(document.kind)) ?? [];
  const real = data?.documents.filter((document) => !isTestKind(document.kind)) ?? [];
  // Where there are test texts, people register with those and not with the real ones.
  const closed = (tests.length > 0 ? tests : real).some((document) => !isConsentKind(document.kind) && !document.inEffect);
  return (
    <div className={styles.stack}>
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید از خواندن قبلی است." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
      {data ? (
        <>
          {closed ? <StatusBanner tone="warning">{tests.length > 0 ? "اینجا فقط با نشانی آزمایشی و متن‌های آزمایشی ثبت‌نام می‌شود. تا هر دو متن آزمایشی منتشر و شروع نشوند، ثبت‌نام بسته است." : "تا شرایط استفاده و سیاست حریم خصوصی هر دو منتشر و شروع نشوند، ثبت‌نام بسته است."}</StatusBanner> : null}
          <DocumentTable label={TITLE} documents={real} />
          {tests.length > 0 ? (
            <RecordSection title="متن‌های آزمایشی" note={TEST_TEXT_NOTE}>
              <DocumentTable label="متن‌های آزمایشی" documents={tests} />
              {data.mayPublish && tests.every((document) => document.inEffect) ? (
                <EndTestTexts onSend={() => setDone(null)} onDone={(text) => { setDone(text); void load(); }} onStale={() => void load()} />
              ) : null}
            </RecordSection>
          ) : null}
          <Acceptance />
        </>
      ) : null}
    </div>
  );
}

/** Terms, privacy policy and consent texts (D-347). The service checks every right again. */
export default function LegalDocumentsPage() {
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="متن‌هایی که کاربران می‌خوانند و می‌پذیرند.">
        <Documents />
      </AdminShell>
    </>
  );
}
