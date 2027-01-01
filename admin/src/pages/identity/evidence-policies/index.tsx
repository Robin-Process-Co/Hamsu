import Head from "next/head";
import Link from "next/link";
import { useCallback, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE } from "../../../components/RequestLists";
import { EvidenceDraft } from "../../../components/identity/EvidenceDraft";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import records from "../../../components/ui/Records.module.css";
import { Flush, Folder, SheetBody, Strip, Term } from "../../../components/ui/Sheet";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { useCommandHold } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { EVIDENCE_API, EVIDENCE_KEYS, EVIDENCE_PAGE, EVIDENCE_WORDS, parsePolicies, versionName, versionState, type PolicyList } from "../../../lib/evidence-policy-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useEditedTabs, usePageTab } from "../../../lib/use-page-tab";

const TITLE = "مدارک هویتی خارجی";
const TABS = ["versions", "prepare"] as const;
const READER_TABS = ["versions"] as const;
type Tab = (typeof TABS)[number];

function Versions({ list }: { list: PolicyList }) {
  const signedOut = useCommandHold().phase === "signed_out";
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  if (list.versions.length === 0) return <SheetBody><p>هنوز نسخه‌ای تهیه نشده است.</p></SheetBody>;
  return (
    <Flush>
      <div className={records.wrap}>
        <table className={records.table} role="table" aria-label="نسخه‌ها">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">نسخه</th>
              <th role="columnheader" scope="col">وضعیت</th>
              <th role="columnheader" scope="col">تعداد قاعده</th>
              <th role="columnheader" scope="col">زمان تهیه</th>
              <th role="columnheader" scope="col">مدت اجرا</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {list.versions.map((entry) => {
              const state = versionState(entry, list.newest);
              return (
                <tr key={entry.version} role="row" className={records.row}>
                  <td role="cell">
                    <Link className={records.name} href={`${EVIDENCE_PAGE}/${entry.version}`}>{versionName(entry.version)}</Link>
                    {entry.changeNote ? <span className={records.sub}><bdi>{entry.changeNote}</bdi></span> : null}
                  </td>
                  <td role="cell"><Status tone={state.tone}>{state.text}</Status></td>
                  <td role="cell"><span className={records.phoneLabel}>تعداد قاعده: </span>{entry.ruleCount.toLocaleString("fa-IR")}</td>
                  <td role="cell"><span className={records.phoneLabel}>زمان تهیه: </span>{formatAdminDateTime(entry.preparedAt)}</td>
                  <td role="cell">
                    <span className={records.phoneLabel}>مدت اجرا: </span>
                    {entry.effectiveFrom ? <>از {formatAdminDateTime(entry.effectiveFrom)}{entry.effectiveUntil ? <> تا {formatAdminDateTime(entry.effectiveUntil)}</> : null}</> : "اجرا نشده است"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Flush>
  );
}

function Policies({ list, reload, onNotice }: { list: PolicyList; reload: () => void; onNotice: (text: string | null) => void }) {
  const [tab, setTab] = usePageTab<Tab>(list.mayPrepare ? TABS : READER_TABS, "versions");
  const [edited, mark] = useEditedTabs();
  const signedOut = useCommandHold().phase === "signed_out";
  const onEdited = useCallback((on: boolean) => mark("prepare", on), [mark]);
  const inForce = list.versions.find((entry) => entry.version === list.inForce) ?? null;
  const waiting = list.versions.find((entry) => entry.version === list.newest && entry.status === "draft") ?? null;
  return (
    <>
      {signedOut ? null : (
        <>
          <Strip>
            <Term label="نسخهٔ در حال اجرا"><span data-in-force={list.inForce ?? "none"}>{inForce ? <Link href={`${EVIDENCE_PAGE}/${inForce.version}`}>{versionName(inForce.version)}</Link> : "ندارد"}</span></Term>
            <Term label="اجرا از">{inForce?.effectiveFrom ? formatAdminDateTime(inForce.effectiveFrom) : null}</Term>
            <Term label="قاعدهٔ در حال اجرا">{inForce ? inForce.ruleCount.toLocaleString("fa-IR") : null}</Term>
            <Term label="منتظر تأیید">{waiting ? <Link href={`${EVIDENCE_PAGE}/${waiting.version}`}>{versionName(waiting.version)}</Link> : "ندارد"}</Term>
          </Strip>
          {inForce ? null : <StatusBanner tone="info">چون نسخه‌ای در حال اجرا نیست، مدرک هویتی هیچ شخص یا شرکت خارجی پذیرفته نمی‌شود.</StatusBanner>}
        </>
      )}
      <Folder>
        <Tabs
          items={[{ id: "versions" as const, label: "نسخه‌ها", count: list.versions.length }, ...(list.mayPrepare ? [{ id: "prepare" as const, label: "تهیهٔ نسخهٔ تازه", edited: edited.prepare }] : [])]}
          value={tab} onChange={setTab} label={TITLE} idBase="evidence-policies"
        />
        <TabPanel idBase="evidence-policies" id="versions" active={tab === "versions"}><Versions list={list} /></TabPanel>
        {list.mayPrepare ? (
          <TabPanel idBase="evidence-policies" id="prepare" active={tab === "prepare"} lazy>
            <EvidenceDraft newest={list.newest} reload={reload} onEdited={onEdited} onSend={() => onNotice(null)}
              onPrepared={() => { onNotice("نسخهٔ تازه به‌صورت پیش‌نویس ثبت شد. تا تأیید نشود اثری ندارد."); setTab("versions"); reload(); }} />
          </TabPanel>
        ) : null}
      </Folder>
    </>
  );
}

function EvidencePolicies() {
  const { data, failed, load } = useAdminRead(EVIDENCE_API, parsePolicies, EVIDENCE_WORDS);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className={styles.stack}>
      {notice ? <StatusBanner tone="success">{notice}</StatusBanner> : null}
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data ? <Policies list={data} reload={() => void load()} onNotice={setNotice} /> : null}
    </div>
  );
}

/** Which documents a reviewer may accept from foreign persons and companies (D-318, D-356). The service decides who may do what. */
export default function EvidencePoliciesPage() {
  const access = useAdminAccess();
  const mayRead = access.phase === "ready" && EVIDENCE_KEYS.some((key) => access.permissions.includes(key));
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="اینجا مشخص می‌شود از اشخاص و شرکت‌های خارجی چه مدرکی پذیرفته می‌شود.">
        {access.phase === "ready" && !mayRead ? <StatusBanner tone="error">{EVIDENCE_WORDS.forbidden}</StatusBanner> : null}
        {mayRead ? <EvidencePolicies /> : null}
      </AdminShell>
    </>
  );
}
