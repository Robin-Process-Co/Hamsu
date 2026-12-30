import Head from "next/head";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { DraftDecision } from "../../../components/legal/DraftDecision";
import { DraftEditor } from "../../../components/legal/DraftEditor";
import { DraftHistory, Versions } from "../../../components/legal/LegalHistory";
import { LegalText } from "../../../components/legal/LegalText";
import styles from "../../../components/legal/legal.module.css";
import { useLegalRead } from "../../../components/legal/use-legal";
import { Button } from "../../../components/ui/Button";
import { Fact, Facts, Record as RecordView, TabbedRecord } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDate } from "../../../lib/admin-date";
import {
  DRAFT_LABELS, KIND_LABELS, LANGUAGES, emptyForm, faNumber, forceState, holdsForm, parseDraft, parseList, parseText, readKind, toTextForm,
  type DraftForm, type LegalKind, type VersionRef,
} from "../../../lib/legal-document-view";
import { useEditedTabs, usePageTab } from "../../../lib/use-page-tab";

const TAB_IDS = ["text", "decision", "versions", "history"] as const;
/** What is being written: the revision it started from and the text as it was then. */
type Edit = { draftId: string | null; base: number; form: DraftForm; initial: string };
const versionText = (ref: VersionRef) => `نسخهٔ ${faNumber(ref.version)}، از ${formatAdminDate(ref.validFrom)}`;

function LegalDocumentView(props: { kind: LegalKind }) {
  const { kind } = props;
  const [tab, setTab] = usePageTab(TAB_IDS, "text");
  const [language, setLanguage] = usePageTab(LANGUAGES, "fa", "group");
  const list = useLegalRead("", parseList);
  const document = list.data?.documents.find((entry) => entry.kind === kind) ?? null;
  const draftId = document?.draft?.draftId ?? null;
  const draft = useLegalRead(draftId ? `/drafts/${draftId}` : null, parseDraft);
  // A new draft starts from the newest published text.
  const newest = document && !document.draft ? (document.next ?? document.current) : null;
  const published = useLegalRead(newest ? `/text?kind=${kind}&version=${encodeURIComponent(newest.version)}` : null, parseText);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [edited, markEdited] = useEditedTabs();
  const [changes, setChanges] = useState(0); // the versions are read again after each change

  const dirty = edit !== null && JSON.stringify(edit.form) !== edit.initial;
  useEffect(() => markEdited("text", dirty), [dirty, markEdited]);
  const typed = Object.values(edited).some(Boolean);
  useKeepsTypedText(typed);

  const loadList = list.load;
  const loadDraft = draft.load;
  const reload = useCallback(() => {
    void loadList();
    void loadDraft();
  }, [loadList, loadDraft]);
  const finish = useCallback((text: string) => {
    setDone(text);
    setChanges((count) => count + 1);
    reload();
  }, [reload]);

  /** The draft on the server, or null while that is not known. `revision` 0: there is none. */
  const saved = !document ? null : draftId === null ? { draftId: null, revision: 0 } : draft.data ? { draftId, revision: draft.data.revision } : null;
  /** Set when the server has another state than the one that is being edited. */
  const newer = edit !== null && saved !== null && (saved.draftId !== edit.draftId || saved.revision !== edit.base) ? saved : null;
  // The answer to a save was lost, and the newest revision is what was typed: it was saved.
  const arrived = newer !== null && edit !== null && draft.data !== null && (edit.draftId === null || edit.draftId === newer.draftId) && newer.revision === edit.base + 1 && holdsForm(draft.data, edit.form);
  useEffect(() => {
    if (!arrived) return;
    setEdit(null);
    setDone("پیش‌نویس ذخیره شده است.");
  }, [arrived]);

  if (!list.data || !document) {
    if (!list.failed && !list.data) return <p role="status">در حال بارگذاری…</p>;
    return (
      <div className={styles.fields}>
        <StatusBanner tone="error">{list.failed ?? "این متن در پاسخ سرویس نبود."}</StatusBanner>
        <div><Button variant="secondary" onClick={() => void list.load()}>خواندن دوباره</Button></div>
      </div>
    );
  }

  const rights = list.data;
  const state = forceState(document);
  const first = !document.current && !document.next;
  const start = (form: DraftForm) => {
    if (!saved) return;
    // Not a choice for a first version; an earlier revision may still say no.
    const ready = first ? { ...form, requiresAcceptance: true } : form;
    setDone(null);
    setEdit({ draftId: saved.draftId, base: saved.revision, form: ready, initial: JSON.stringify(ready) });
  };
  const failed = list.failed ?? draft.failed;
  const waitsForMe = document.draft?.status === "submitted" && rights.mayPublish;

  return (
    <TabbedRecord>
      <RecordView>
        <Facts summary>
          <Fact label="اکنون"><Status tone={state.tone}>{state.label}</Status></Fact>
          <Fact label="نسخهٔ کنونی">{document.current ? versionText(document.current) : "ندارد"}</Fact>
          <Fact label="نسخهٔ بعدی">{document.next ? versionText(document.next) : "ندارد"}</Fact>
          <Fact label="پیش‌نویس">{document.draft ? DRAFT_LABELS[document.draft.status] : "ندارد"}</Fact>
        </Facts>
      </RecordView>
      {state.note ? <p>{state.note}</p> : null}
      {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
      {failed ? (
        <div className={styles.fields}>
          <StatusBanner tone="error">{failed} آنچه می‌بینید شاید تازه نباشد.</StatusBanner>
          <div><Button variant="secondary" onClick={reload}>خواندن دوباره</Button></div>
        </div>
      ) : null}
      <Tabs
        items={[
          { id: "text", label: "متن", edited: dirty },
          { id: "decision", label: "ارسال و انتشار", edited: edited.publish || edited.return, attention: waitsForMe ? "در انتظار تصمیم" : undefined },
          { id: "versions", label: "نسخه‌های منتشرشده" },
          { id: "history", label: "سابقهٔ پیش‌نویس", disabledReason: document.draft || tab === "history" ? undefined : "پیش‌نویسی باز نیست" },
        ]}
        value={tab}
        onChange={setTab}
        label="بخش‌های این متن"
        idBase="legal"
      />
      <TabPanel idBase="legal" id="text" active={tab === "text"}>
        {edit ? (
          <div className={styles.stack}>
            {newer && !arrived ? (
              <div className={styles.fields} role="group" aria-label="پیش‌نویس تغییر کرده است">
                <StatusBanner tone="warning">
                  {newer.draftId === null ? "پیش‌نویسی که باز کرده بودید دیگر باز نیست." : `پیش‌نویس در این میان تغییر کرده و اکنون ویرایش ${faNumber(newer.revision)} است.`}{" "}
                  نوشتهٔ شما اینجا مانده و ذخیره نشده است. نسخهٔ تازه را در زبانهٔ «سابقهٔ پیش‌نویس» یا «نسخه‌های منتشرشده» ببینید.
                </StatusBanner>
                <div className={records.confirm}>
                  <Button variant="secondary" onClick={() => setEdit({ ...edit, draftId: newer.draftId, base: newer.revision })}>نوشتهٔ خودم را نگه می‌دارم</Button>
                  <Button variant="ghost" onClick={() => setEdit(null)}>نوشتهٔ خودم را کنار می‌گذارم</Button>
                </div>
              </div>
            ) : null}
            <DraftEditor
              kind={kind} draftId={edit.draftId} base={edit.base} form={edit.form} first={first} submitted={document.draft?.status === "submitted"} blocked={newer !== null || saved === null}
              language={language} onLanguage={setLanguage}
              onChange={(form) => setEdit((current) => (current ? { ...current, form } : current))}
              onSaved={() => { setEdit(null); finish("پیش‌نویس ذخیره شد."); }}
              onCancel={() => { if (!dirty || window.confirm("تغییرات ذخیره‌نشده از بین می‌رود. ویرایش بسته شود؟")) setEdit(null); }}
              onStale={reload}
            />
          </div>
        ) : document.draft ? (
          draft.data ? (
            <div className={styles.stack}>
              <LegalText content={draft.data.shown.content} label="پیش‌نویس" language={language} onLanguage={setLanguage} />
              {rights.mayWrite ? (
                <div>
                  <Button variant="secondary" onClick={() => {
                    const { shown } = draft.data!;
                    start({ text: toTextForm(shown.content), validFrom: shown.validFrom ?? "", requiresAcceptance: shown.requiresAcceptance, changeNote: "" });
                  }}>ویرایش پیش‌نویس</Button>
                </div>
              ) : null}
            </div>
          ) : draft.failed ? null : <p role="status">در حال بارگذاری…</p>
        ) : (
          <div className={styles.stack}>
            {newest && published.data ? <LegalText content={published.data} label={`نسخهٔ ${faNumber(newest.version)}`} language={language} onLanguage={setLanguage} /> : null}
            {newest && !published.data ? (published.failed ? <StatusBanner tone="error">{published.failed}</StatusBanner> : <p role="status">در حال بارگذاری…</p>) : null}
            {newest ? null : <p>هنوز متنی نوشته نشده است.</p>}
            {rights.mayWrite ? (
              <div>
                <Button variant="secondary" disabled={newest !== null && !published.data}
                  onClick={() => start(published.data ? { ...emptyForm(kind), text: toTextForm(published.data) } : emptyForm(kind))}>
                  {newest ? "نوشتن نسخهٔ تازه از روی این متن" : "نوشتن پیش‌نویس"}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </TabPanel>
      <TabPanel idBase="legal" id="decision" active={tab === "decision"}>
        {!document.draft ? <p>پیش‌نویسی برای ارسال یا انتشار وجود ندارد.</p>
          : draft.data ? <DraftDecision key={draft.data.draftId} draft={draft.data} rights={rights} edited={dirty} onTyped={markEdited} onDone={finish} onStale={reload} />
            : draft.failed ? null : <p role="status">در حال بارگذاری…</p>}
      </TabPanel>
      <TabPanel idBase="legal" id="versions" active={tab === "versions"} lazy>
        <Versions key={changes} kind={kind} current={document.current?.version ?? null} language={language} onLanguage={setLanguage} />
      </TabPanel>
      <TabPanel idBase="legal" id="history" active={tab === "history"} lazy>
        {document.draft && draft.data ? <DraftHistory draft={draft.data} language={language} onLanguage={setLanguage} /> : <p>پیش‌نویسی باز نیست. سابقهٔ هر نسخهٔ منتشرشده زیر همان نسخه آمده است.</p>}
      </TabPanel>
    </TabbedRecord>
  );
}

export default function LegalDocumentPage() {
  const router = useRouter();
  const kind = readKind(router.query.kind);
  const title = kind ? KIND_LABELS[kind] : "متن حقوقی";
  return (
    <>
      <Head>
        <title>{`${title} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={title}>
        {kind ? <LegalDocumentView key={kind} kind={kind} /> : router.isReady ? <StatusBanner tone="error">چنین متنی وجود ندارد.</StatusBanner> : null}
      </AdminShell>
    </>
  );
}
