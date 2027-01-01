import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE, SUPER_ADMIN_ONLY } from "../../../components/RequestLists";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextArea } from "../../../components/ui/Field";
import { Entries, Fact, Facts, Openable, RecordSection, Settings } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import {
  accountMoved, ANSWER_LIMIT, CATEGORY_STATUS_LABELS, CATEGORY_STATUS_TONES, CHECK_LIMIT, categoryError, categoryProblems, categoryWord, changeWords, feeWord, parseCategoryDetail, restrictionWord,
  type CategoryDetail, type CategoryResult,
} from "../../../lib/category-correction-view";
import { KYC_KIND_LABELS, KYC_STATUS_LABELS } from "../../../lib/kyc-labels";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useRequestStep, type RequestStep } from "../../../lib/use-request-step";

const TITLE = "درخواست اصلاح نوع حساب";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "این درخواست پیدا نشد." };
const CHANGES = "نوع حساب همان لحظه عوض می‌شود، پرونده‌های قبلی بسته می‌شوند و احراز هویت از ابتدا شروع می‌شود.";
const STAYS = "بدهی‌ها، تعهدها و محدودیت‌ها همان که هست می‌ماند.";
const country = new Intl.DisplayNames(["fa"], { type: "region" });

function Take(props: RequestStep) {
  const { busy, error, send } = useRequestStep(props);
  return (
    <RecordSection title="شروع بررسی" note="پس از شروع، کاربر وضعیت «در حال بررسی» را می‌بیند. سپس می‌توانید تصمیم را ثبت کنید.">
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div><Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send("take", {}, "بررسی شروع شد.")}>شروع بررسی</Button></div>
    </RecordSection>
  );
}

/** The decision, the answer that the person reads, and the note that only operators see. */
function Decide({ request, ...props }: RequestStep & { request: CategoryDetail }) {
  const { busy, error, send } = useRequestStep(props);
  const [result, setResult] = useState<CategoryResult | "">("");
  const [answer, setAnswer] = useState("");
  const [check, setCheck] = useState("");
  const [problems, setProblems] = useState<ReturnType<typeof categoryProblems>>({});
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useKeepsTypedText(answer !== "" || check !== "");
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = categoryProblems(result, answer, check);
    setProblems(found);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function submit() {
    if (!result) return;
    await send(result, { answer: answer.trim(), ...(result === "approve" ? { evidenceCheck: check.trim() } : {}) },
      result === "approve" ? "نوع حساب عوض شد. کاربر باید احراز هویت را از ابتدا انجام دهد." : "پاسخ ثبت شد و نوع حساب عوض نشد.");
    setAsking(false);
  }

  return (
    <RecordSection title="تصمیم" note={`با تأیید، ${CHANGES} ${STAYS}`}>
      <div className={styles.fields}>
        <SelectInput label="نتیجه" requirement="required" value={result} error={problems.result} disabled={asking}
          onChange={(event) => { setResult(event.target.value as CategoryResult | ""); setProblems({}); }}>
          <option value="">انتخاب کنید</option>
          <option value="approve">نوع حساب عوض شود</option>
          <option value="decline">پذیرفته نمی‌شود</option>
        </SelectInput>
        <TextArea label="متن پاسخ" hint="کاربر همین متن را می‌خواند. اطلاعات هویتی یا اطلاعات شخص دیگری را ننویسید." requirement="required" rows={4} maxLength={ANSWER_LIMIT}
          value={answer} error={problems.answer} disabled={asking} onChange={(event) => { setAnswer(event.target.value); setProblems({}); }} />
        {result === "approve" ? (
          <TextArea label="کدام مدرک و چگونه بررسی شد؟" hint="فقط مدیر ارشد این شرح را می‌بیند. شمارهٔ ملی یا شمارهٔ گذرنامه ننویسید." requirement="required" rows={2} maxLength={CHECK_LIMIT}
            value={check} error={problems.check} disabled={asking} onChange={(event) => { setCheck(event.target.value); setProblems({}); }} />
        ) : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {asking ? (
          <div role="group" aria-label="ثبت تصمیم">
            <p ref={question} tabIndex={-1} className={styles.question}>
              {result === "approve"
                ? <><strong>نوع حساب {changeWords(request)} عوض شود؟</strong> {CHANGES} {STAYS}</>
                : <><strong>درخواست با همین پاسخ پذیرفته نشود؟</strong> درخواست بسته می‌شود و نوع حساب عوض نمی‌شود.</>}
            </p>
            <div className={records.confirm}>
              <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
              <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void submit()}>{result === "approve" ? "نوع حساب عوض شود" : "پذیرفته نشود"}</Button>
            </div>
          </div>
        ) : <div><Button variant="primary" onClick={ask}>ثبت تصمیم</Button></div>}
      </div>
    </RecordSection>
  );
}

function Account({ data }: { data: CategoryDetail }) {
  return (
    <RecordSection title="وضعیت این حساب" note="تعهدهای دیگر این کاربر در این صفحه نیامده است.">
      {data.party ? (
        <Facts>
          <Fact label="محدودیت">{data.party.restrictions.length > 0 ? data.party.restrictions.map(restrictionWord).join("، ") : "محدودیت هویتی ثبت نشده است"}</Fact>
          <Fact label="کارمزد">{feeWord(data.party.feeDebt)}</Fact>
        </Facts>
      ) : null}
      <Entries empty="پروندهٔ احراز هویتی ندارد." items={data.cases.map((item) => ({
        key: item.id,
        name: <Link href={`/identity/kyc/cases/${item.id}`}>{KYC_KIND_LABELS[item.caseKind] ?? `پروندهٔ ناشناخته (${item.caseKind})`}</Link>,
        state: KYC_STATUS_LABELS[item.status] ?? `ناشناخته (${item.status})`,
      }))} />
      {data.changes.length > 0 ? (
        <Openable name="تغییرهای قبلی نوع حساب" sub={`${data.changes.length.toLocaleString("fa-IR")} بار`}>
          <Entries empty="" items={data.changes.map((change) => ({
            key: change.at, name: `از ${categoryWord(change.from)} به ${categoryWord(change.to)}`,
            state: `${change.byRequest ? "با تأیید مدیر ارشد" : "توسط خود کاربر"}، ${formatAdminDateTime(change.at)}`,
          }))} />
        </Openable>
      ) : null}
      <div><Link href={`/identity/parties/users/${data.userAccountId}`}>حساب این کاربر</Link></div>
    </RecordSection>
  );
}

function History({ events }: { events: CategoryDetail["events"] }) {
  if (events.length === 0) return null;
  return (
    <RecordSection title="سابقه">
      {events.map((event, index) => (
        <Openable key={`${event.at} ${event.status}`} open={event.answer !== null && index === events.length - 1 ? true : undefined}
          name={CATEGORY_STATUS_LABELS[event.status]} sub={formatAdminDateTime(event.at)}>
          <Facts>
            <Fact label="اپراتور" code="long">{event.operatorId}</Fact>
            {event.answer !== null ? <Fact label="پاسخ به کاربر"><bdi className={styles.written}>{event.answer}</bdi></Fact> : null}
            {event.evidenceCheck !== null ? <Fact label="شرح بررسی مدرک"><bdi className={styles.written}>{event.evidenceCheck}</bdi></Fact> : null}
          </Facts>
        </Openable>
      ))}
    </RecordSection>
  );
}

function Request({ id }: { id: string }) {
  const url = `/api/category-corrections/${encodeURIComponent(id)}`;
  const { data, failed, load } = useAdminRead(url, parseCategoryDetail, WORDS);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const signedOut = useCommandHold().phase === "signed_out";
  const step: RequestStep = {
    url, staleCode: "CATEGORY_REQUEST_CHANGED", errorOf: categoryError,
    onSend: () => setNotice(null),
    onDone: (text) => { setNotice({ tone: "success", text }); void load(); },
    onStale: () => { setNotice({ tone: "warning", text: categoryError("CATEGORY_REQUEST_CHANGED", 409) }); void load(); },
    onRefused: (code) => { if (accountMoved(code)) void load(); },
  };
  return (
    <Settings>
      {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data ? (
        <>
          {signedOut ? <p>{SIGNED_OUT_NOTE}</p> : (
            <>
              <Facts summary>
                <Fact label="تغییر">{changeWords(data)}</Fact>
                <Fact label="وضعیت"><Status tone={CATEGORY_STATUS_TONES[data.status]}><span data-category-status={data.status}>{CATEGORY_STATUS_LABELS[data.status]}</span></Status></Fact>
                <Fact label="شمارهٔ پیگیری" code="short">{data.reference}</Fact>
                <Fact label="زمان ثبت">{formatAdminDateTime(data.createdAt)}</Fact>
              </Facts>
              <RecordSection title="نوشتهٔ کاربر">
                <Facts>
                  <Fact label="چرا نادرست است"><bdi className={styles.written}>{data.reason}</bdi></Fact>
                  <Fact label="مدرکی که نام برده"><bdi className={styles.written}>{data.evidence}</bdi></Fact>
                  {data.details.nationality ? <Fact label="ملیت">{country.of(data.details.nationality)}</Fact> : (
                    <>
                      <Fact label="نام"><bdi>{data.details.firstName} {data.details.lastName}</bdi></Fact>
                      <Fact label="کد ملی" code="short">{data.details.nationalIdMasked}</Fact>
                      <Fact label="موبایل" code="short">{data.details.mobileMasked}</Fact>
                    </>
                  )}
                </Facts>
              </RecordSection>
              <Account data={data} />
            </>
          )}
          {data.status === "received" ? <Take {...step} /> : null}
          {data.status === "in_review" ? <Decide {...step} request={data} /> : null}
          {signedOut ? null : <History events={data.events} />}
        </>
      ) : null}
    </Settings>
  );
}

/** One request to correct whether an account is Iranian or not (D-348): taking it into review and deciding it. */
export default function CategoryCorrectionPage() {
  const router = useRouter();
  const access = useAdminAccess();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE}>
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin && id ? <Request key={id} id={id} /> : null}
      </AdminShell>
    </>
  );
}
