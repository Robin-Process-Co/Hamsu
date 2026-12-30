import { useState, type ReactNode } from "react";
import { formatAdminDate, formatAdminDateTime } from "../../lib/admin-date";
import {
  EVENT_LABELS, faNumber, isConsentKind, parseDraft, parseText, parseVersions, type DraftEvent, type Language, type LegalDraft, type LegalKind,
} from "../../lib/legal-document-view";
import { Button } from "../ui/Button";
import { Entries, Fact, Facts, Openable, RecordSection } from "../ui/Record";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";
import { LegalText } from "./LegalText";
import styles from "./legal.module.css";
import { useLegalRead } from "./use-legal";

type Reading = { language: Language; onLanguage: (language: Language) => void };
const who = (id: string) => <bdi dir="ltr" title={id}>{id.slice(0, 8)}</bdi>;

function Waiting(props: { failed: string | null; load: () => Promise<boolean> }) {
  if (!props.failed) return <p role="status">در حال بارگذاری…</p>;
  return (
    <>
      <StatusBanner tone="error">{props.failed}</StatusBanner>
      <div><Button variant="secondary" onClick={() => void props.load()}>خواندن دوباره</Button></div>
    </>
  );
}

/** What happened to a draft, with the references of a publication. */
function Events(props: { events: DraftEvent[] }) {
  return (
    <Entries
      empty="هنوز ارسال نشده است."
      items={props.events.map((event) => ({
        key: `${event.at} ${event.action}`,
        name: (
          <>
            <strong>{EVENT_LABELS[event.action]}</strong>، ویرایش {faNumber(event.revision)}
            {event.reason ? <>: <bdi>{event.reason}</bdi></> : null}
            {event.approvalReference ? <>، تأیید مالک: <bdi>{event.approvalReference}</bdi></> : null}
            {event.legalReviewReference ? <>، بررسی حقوقی: <bdi>{event.legalReviewReference}</bdi></> : null}
            {event.soleApproval ? "، نویسنده و منتشرکننده یک نفر بوده است" : null}
          </>
        ),
        state: <>{formatAdminDateTime(event.at)}، {who(event.operatorId)}</>,
      }))}
    />
  );
}

function RevisionText(props: Reading & { draftId: string; revision: number }) {
  const { data, failed, load } = useLegalRead(`/drafts/${props.draftId}?revision=${props.revision}`, parseDraft);
  // An answer about another revision is not shown under this name.
  if (!data || data.shown.revision !== props.revision) return <Waiting failed={data ? "این ویرایش خوانده نشد." : failed} load={load} />;
  return (
    <>
      <Facts>
        <Fact label="روز شروع">{data.shown.validFrom ? formatAdminDate(data.shown.validFrom) : "تعیین نشده"}</Fact>
        <Fact label="پذیرش">{data.shown.requiresAcceptance ? "از همه پرسیده می‌شود" : "پذیرش‌های قبلی معتبر می‌ماند"}</Fact>
      </Facts>
      <LegalText content={data.shown.content} label={`ویرایش ${faNumber(props.revision)}`} language={props.language} onLanguage={props.onLanguage} />
    </>
  );
}

/** Reads its content when it is first opened. */
function LazyRow(props: { name: string; sub: ReactNode; state?: ReactNode; children: () => ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <Openable name={props.name} sub={props.sub} state={props.state} onToggle={(open) => { if (open) setOpened(true); }}>
      {opened ? <div className={styles.fields}>{props.children()}</div> : null}
    </Openable>
  );
}

export function DraftHistory(props: Reading & { draft: LegalDraft }) {
  const { draft } = props;
  return (
    <div className={styles.stack}>
      <RecordSection title="ارسال و تصمیم"><Events events={draft.events} /></RecordSection>
      <RecordSection title="ویرایش‌ها">
        <div>
          {draft.revisions.map((entry) => (
            <LazyRow key={`${draft.draftId} ${entry.revision}`} name={`ویرایش ${faNumber(entry.revision)}`}
              sub={<><bdi>{entry.changeNote}</bdi>، {formatAdminDateTime(entry.writtenAt)}، {who(entry.writtenBy)}</>}>
              {() => <RevisionText draftId={draft.draftId} revision={entry.revision} language={props.language} onLanguage={props.onLanguage} />}
            </LazyRow>
          ))}
        </div>
      </RecordSection>
    </div>
  );
}

function PublishedText(props: Reading & { kind: LegalKind; version: string }) {
  const { data, failed, load } = useLegalRead(`/text?kind=${props.kind}&version=${encodeURIComponent(props.version)}`, parseText);
  if (!data) return <Waiting failed={failed} load={load} />;
  return <LegalText content={data} label={`نسخهٔ ${faNumber(props.version)}`} language={props.language} onLanguage={props.onLanguage} />;
}

function Publication(props: { draftId: string }) {
  const { data, failed, load } = useLegalRead(`/drafts/${props.draftId}`, parseDraft);
  return data ? <Events events={data.events} /> : <Waiting failed={failed} load={load} />;
}

/** Published versions, newest first. Each keeps its exact text; the counts name nobody. */
export function Versions(props: Reading & { kind: LegalKind; current: string | null }) {
  const { data, failed, load } = useLegalRead(`/versions?kind=${props.kind}`, parseVersions);
  if (!data) return <Waiting failed={failed} load={load} />;
  if (data.length === 0) return <p>هنوز نسخه‌ای منتشر نشده است.</p>;
  return (
    <div>
      {data.map((entry) => (
        <LazyRow
          key={entry.version}
          name={`نسخهٔ ${faNumber(entry.version)}`}
          sub={<>شروع از {formatAdminDate(entry.validFrom)}</>}
          state={!entry.started ? <Status tone="wait">هنوز شروع نشده</Status>
            : entry.version === props.current ? <Status tone="good">نسخهٔ کنونی</Status> : "جایگزین شده"}
        >
          {() => (
            <>
              <Facts>
                <Fact label="پذیرفته‌شده">{entry.acceptedBy.toLocaleString("fa-IR")} حساب</Fact>
                <Fact label="پذیرش">{entry.requiresAcceptance ? "از همه پرسیده می‌شود" : "پذیرش‌های قبلی معتبر ماند"}</Fact>
                {isConsentKind(props.kind) ? <Fact label="برای حریم خصوصی">{entry.privacyVersion ? `نسخهٔ ${faNumber(entry.privacyVersion)}` : "ثبت نشده"}</Fact> : null}
                <Fact label="زمان انتشار">{formatAdminDateTime(entry.publishedAt)}</Fact>
                <Fact label="منتشرکننده">{who(entry.publishedBy)}</Fact>
              </Facts>
              <PublishedText kind={props.kind} version={entry.version} language={props.language} onLanguage={props.onLanguage} />
              {entry.draftId ? <Publication draftId={entry.draftId} /> : <p>سابقهٔ پیش‌نویس این نسخه ثبت نشده است.</p>}
            </>
          )}
        </LazyRow>
      ))}
    </div>
  );
}
