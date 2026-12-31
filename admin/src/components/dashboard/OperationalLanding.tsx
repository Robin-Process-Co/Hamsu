import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { formatAdminDateTime, formatSince } from "../../lib/admin-date";
import { ADMIN_COPY, accessContextFromSnapshot, buildNavTree } from "../../lib/admin-nav";
import { AUDIT_NOBODY_LABELS, AUDIT_STATUS_LABELS, AUDIT_STATUS_TONES, auditActionLabel } from "../../lib/audit-labels";
import { REVIEW_LIST_LIMIT, isOpenCase } from "../../lib/confirmation-review-view";
import {
  AREA_LABELS, approvalWork, caseWork, categoryWork, configHealth, confirmationWork, countWords, draftWork, elapsed, emailHealth, emptyWords, finnotechHealth, incidentHealth, isLook, isLost, isStale,
  legalHealth, legalWork, listsState, orderServices, orderWork, pastEndWork, privacyWork, scannerHealth, runningFirst, servicesWords, splitCases, untilWords, verdict,
  type Activity, type Area, type Cases, type Competition, type Health, type SourceState, type WorkItem, type WorkList,
} from "../../lib/dashboard";
import { KYC_KIND_LABELS, label } from "../../lib/kyc-labels";
import { MODE_LABELS, competitionStatus, labelOf } from "../../lib/market-admin-labels";
import { useAdminAccess } from "../../lib/use-admin-access";
import { useDashboard, type Source } from "../../lib/use-dashboard";
import { AdminNavIcon } from "../AdminNavIcon";
import { Button } from "../ui/Button";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";
import styles from "./OperationalLanding.module.css";

const fa = (value: number) => value.toLocaleString("fa-IR");
const WORK_SHOWN = 8;
/** On a phone. The rows between the two numbers are left out by the style sheet, so both views come from one list. */
const WORK_SHOWN_NARROW = 5;
const LATE_SHOWN = 3;
const COMPETITIONS_SHOWN = 5;
const ACTIVITY_SHOWN = 6;

/** Why there is nothing to show: not read yet, not allowed, or no answer. Never the words for "nothing waits". */
const STATE_WORDS: Partial<Record<SourceState, string>> = {
  loading: "در حال خواندن…", restricted: "حساب شما اجازهٔ دیدن این بخش را ندارد.", failed: "خوانده نشد.",
};

/** `folds`: on a phone the panel shows only its head until it is opened. Wider pages always show the whole panel. */
function Panel(props: { title: string; note?: ReactNode; more?: { href: string; text: string }; busy?: boolean; folds?: boolean; children: ReactNode }) {
  const id = useId();
  const [opened, setOpened] = useState(false);
  return (
    <section className={styles.panel} aria-labelledby={id} aria-busy={props.busy} data-folded={(props.folds && !opened) || undefined}>
      <header className={styles.panelHead}>
        <h2 id={id} tabIndex={-1} className={styles.panelTitle}>{props.title}</h2>
        {props.note ? <span className={styles.panelNote}>{props.note}</span> : null}
        {props.more ? <Link className={styles.more} href={props.more.href}>{props.more.text}</Link> : null}
        {props.folds ? (
          <button type="button" id={`${id}-fold`} className={styles.fold} aria-expanded={opened} aria-controls={`${id}-body`} aria-labelledby={`${id}-fold ${id}`} onClick={() => setOpened(!opened)}>
            {opened ? "بستن" : "باز کردن"}
          </button>
        ) : null}
      </header>
      <div id={`${id}-body`} className={styles.panelBody}>{props.children}</div>
    </section>
  );
}

/**
 * A button that reads. Closed while an answer is awaited: some of these reads are recorded, and each click would add one.
 * `aria-disabled` and not `disabled`, which would take the focus of the keyboard away.
 */
function ReadButton({ busy, onRead, children }: { busy: boolean; onRead: () => void; children: ReactNode }) {
  return <Button variant="secondary" onClick={busy ? undefined : onRead} aria-disabled={busy} aria-busy={busy}>{children}</Button>;
}

/** Reads again what failed. When it goes away with the focus on it, the heading of its panel takes the focus. */
function Again({ sources, busy }: { sources: Array<Source<unknown>>; busy: boolean }) {
  const place = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const here = place.current;
    return () => {
      if (here?.contains(document.activeElement)) here.closest("section")?.querySelector("h2")?.focus();
    };
  }, []);
  return <span ref={place}><ReadButton busy={busy} onRead={() => sources.forEach((source) => void source.load())}>{busy ? "در حال خواندن…" : ADMIN_COPY.retry}</ReadButton></span>;
}

/** Tells a reader of the screen that a read asked for has started, and how it ended, also when nothing on the page changes by it. */
function Heard({ sources }: { sources: Array<Source<unknown>> }) {
  const reading = sources.some((source) => source.reading);
  const [asked, setAsked] = useState(false);
  if (reading && !asked) setAsked(true);
  const failed = sources.filter((source) => source.state === "failed").length;
  return (
    <p className="visually-hidden" role="status">
      {!asked ? null : reading ? "خواندن دوباره آغاز شد." : failed ? `خواندن دوباره تمام شد؛ ${fa(failed)} بخش بی‌پاسخ ماند.` : "خواندن دوباره تمام شد."}
    </p>
  );
}

/** The state of one read in place of its content, with the way to try again. */
function Unread({ source }: { source: Source<unknown> }) {
  return (
    <div className={styles.unread}>
      <p role={source.state === "loading" ? "status" : undefined}>{STATE_WORDS[source.state]}</p>
      {source.state === "failed" ? <Again sources={[source]} busy={source.reading} /> : null}
    </div>
  );
}

/** Above what an earlier read gave, when the last one failed. */
function Stale({ source }: { source: Source<unknown> }) {
  return isStale(source) ? (
    <div className={styles.partial}>
      <p>تازه خوانده نشد؛ آنچه می‌بینید از خواندن قبلی است.</p>
      <Again sources={[source]} busy={source.reading} />
    </div>
  ) : null;
}

/** One count. Its link opens a list of exactly what it counts; the note names what else is there. */
function Figure(props: { source: Source<unknown>; name: string; href: string; value: number; more?: boolean; note: string | null; late?: boolean }) {
  const { state, data } = props.source;
  const read = data !== null;
  return (
    <li className={styles.figure}>
      <Link href={props.href} className={styles.figureLink}>
        <span className={styles.figureName}>
          {props.name}
          <svg viewBox="0 0 20 20" width={16} height={16} aria-hidden="true" focusable="false"><path d="m12 5-5 5 5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
        <span className={styles.figureValue} data-read={read || undefined}>
          {read ? <>{fa(props.value)}{props.more ? <small> یا بیشتر</small> : null}</> : state === "loading" ? "…" : "—"}
        </span>
        <span className={styles.figureNote} data-late={(read && props.late) || undefined}>
          {read ? (state === "failed" ? "از خواندن قبلی است" : props.note) : state === "restricted" ? "اجازهٔ دیدن ندارید" : STATE_WORDS[state]}
        </span>
      </Link>
    </li>
  );
}

/** The queue of everything that waits, with a filter by its area. The areas are the ones this account may read. */
function Work(props: { items: WorkItem[]; lists: Array<WorkList & { source: Source<unknown> }> }) {
  const [chosen, setChosen] = useState<Area | null>(null);
  const [whole, setWhole] = useState(false);
  const areas = (Object.keys(AREA_LABELS) as Area[]).filter((name) => props.lists.some((list) => list.area === name));
  const area = chosen && areas.includes(chosen) ? chosen : null;
  const items = area ? props.items.filter((item) => item.area === area) : props.items;
  const sources = props.lists.map((list) => list.source);
  const loading = sources.some((source) => source.state === "loading");
  const failed = sources.filter((source) => source.state === "failed");
  const lost = sources.filter(isLost).length;
  const stale = sources.filter(isStale).length;
  const readable = sources.some((source) => source.data !== null);
  const shown = whole ? items : items.slice(0, WORK_SHOWN);
  const stateOf = (name: Area | null) => listsState(name ? props.lists.filter((list) => list.area === name) : props.lists);
  const countOf = (name: Area | null) => (name ? props.items.filter((item) => item.area === name).length : props.items.length);
  const here = stateOf(area);
  return (
    <Panel title="کارهای منتظر اقدام" note={readable ? "مهلت‌گذشته‌ها اول، سپس قدیمی‌ترها" : undefined} busy={loading}>
      {areas.length > 1 ? (
        <div className={styles.filter} role="group" aria-label="بخش کارها">
          {[null, ...areas].map((name) => (
            <button key={name ?? "all"} type="button" className={styles.filterItem} aria-pressed={area === name} onClick={() => setChosen(name)}>
              {name ? AREA_LABELS[name] : "همه"}
              {/* An area that was not read has no number: a zero would say that nothing waits there. */}
              <span className={styles.count}>{countWords(stateOf(name), countOf(name))}</span>
            </button>
          ))}
        </div>
      ) : null}
      {lost || stale ? (
        <div className={styles.partial}>
          <p>{[lost ? `${fa(lost)} فهرست خوانده نشد؛ شاید کارهای دیگری هم باشد.` : "", stale ? `${fa(stale)} فهرست از خواندن قبلی است.` : ""].filter(Boolean).join(" ")}</p>
          {failed.length ? <Again sources={failed} busy={sources.some((source) => source.reading)} /> : null}
        </div>
      ) : null}
      {items.length ? (
        <>
        {/* The names of the columns, for the eye: each row is one link that already reads in this order. */}
        <div className={`${styles.cols} ${styles.colNames}`} aria-hidden="true">
          <span className={styles.name}>کار</span><span className={styles.rowKind}>نوع</span><span>وضعیت</span><span>زمان</span>
        </div>
        <ul className={styles.rows}>
          {shown.map((item, index) => (
            <li key={item.id} data-wide={(!whole && index >= WORK_SHOWN_NARROW) || undefined}>
              <Link href={item.href} className={`${styles.cols} ${styles.row}`} data-late={item.late || undefined}>
                <span className={styles.rowIcon}><AdminNavIcon name={item.icon} /></span>
                <span className={styles.name}><bdi>{item.title}</bdi></span>
                <span className={styles.rowKind}>{item.kind}</span>
                <span className={styles.rowState}><Status tone={item.late ? "bad" : "wait"}>{item.state}</Status></span>
                <span className={styles.rowTime}>{item.since ? <time dateTime={item.since} title={formatAdminDateTime(item.since)}>{formatSince(item.since)}</time> : null}</span>
              </Link>
            </li>
          ))}
        </ul>
        </>
      ) : loading ? <p className={styles.empty} role="status">{STATE_WORDS.loading}</p>
        : area || readable ? <p className={styles.empty}>{emptyWords(here, area !== null)}</p> : null}
      {items.length > WORK_SHOWN_NARROW || here.cut ? (
        <div className={styles.foot} data-narrow={(items.length <= WORK_SHOWN && !here.cut) || undefined}>
          <span><span className={styles.wideOnly}>{fa(shown.length)}</span><span className={styles.narrowOnly}>{fa(whole ? shown.length : Math.min(items.length, WORK_SHOWN_NARROW))}</span> کار از {here.cut ? "بیش از " : ""}{fa(items.length)} کار{here.cut ? ". باقی در فهرست خودشان‌اند." : ""}</span>
          {items.length > WORK_SHOWN_NARROW ? <span className={items.length > WORK_SHOWN ? undefined : styles.narrowOnly}><Button variant="ghost" onClick={() => setWhole(!whole)}>{whole ? "نمایش کمتر" : "نمایش همه"}</Button></span> : null}
        </div>
      ) : null}
    </Panel>
  );
}

function Services({ entries }: { entries: Array<{ name: string; source: Source<unknown>; health: Health | null }> }) {
  return (
    <Panel title="سلامت سامانه" note={servicesWords(entries.map(({ health, source }) => ({ health, state: source.state })))} folds busy={entries.some((entry) => entry.source.state === "loading")}>
      <ul className={styles.rows}>
        {entries.map(({ name, source, health }) => (
          <li key={name}>
            {health ? (
              <Link href={health.href} className={styles.service} data-bad={health.tone === "bad" || undefined}>
                <span className={styles.serviceName}>{health.label}</span>
                <Status tone={health.tone}>{health.state}</Status>
                {health.detail || source.state === "failed" ? (
                  <span className={styles.sub}>{[source.state === "failed" ? "از خواندن قبلی است." : "", health.detail].filter(Boolean).join(" ")}</span>
                ) : null}
              </Link>
            ) : (
              <div className={styles.service}>
                <span className={styles.serviceName}>{name}</span>
                <span className={styles.sub}>{STATE_WORDS[source.state]}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Running competitions, the next one to end first and those past their end last. The bar is the share of its time that has passed; the words say the rest. */
function Running({ source }: { source: Source<{ items: Competition[]; more: boolean }> }) {
  // The time left is counted from now, also when the list is from an earlier read or the page stays open. This reads nothing.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = Date.now();
  const running = runningFirst(source.data?.items ?? [], now);
  return (
    <Panel title="رقابت‌های در جریان" note="نزدیک‌ترین پایان اول" more={{ href: "/marketplace/competitions", text: "همهٔ رقابت‌ها" }} folds busy={source.state === "loading"}>
      <Stale source={source} />
      {!source.data ? <Unread source={source} /> : running.length === 0 ? <p className={styles.empty}>اکنون رقابتی در جریان نیست.</p> : (
        <ul className={styles.rows}>
          {running.slice(0, COMPETITIONS_SHOWN).map((item) => {
            const state = competitionStatus(item);
            const left = untilWords(item.endTime, now);
            return (
              <li key={item.opportunityId}>
                <Link href={`/marketplace/competitions/${item.opportunityId}`} className={styles.run}>
                  <span className={styles.rowMain}>
                    <span className={styles.name}><bdi>{item.title || "رقابت بدون عنوان"}</bdi></span>
                    <span className={styles.sub}>{labelOf(MODE_LABELS, item.mode)}، {fa(item.activeOfferCount)} پیشنهاد فعال{state.paused ? "، " : null}{state.paused ? <b>{state.label}</b> : null}</span>
                  </span>
                  <span className={styles.runTime}>
                    <span>{left ? `${left} تا پایان` : "زمان پایان رسیده است"}</span>
                    <span className={styles.track} aria-hidden="true"><span className={styles.fill} data-paused={state.paused || undefined} style={{ inlineSize: `${elapsed(item.startTime, item.endTime, now)}%` }} /></span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {source.data?.more ? <p className={styles.foot}>فقط {fa(source.data.items.length)} رقابت خوانده شده است؛ شاید رقابتی زودتر از این‌ها پایان یابد.</p>
        : running.length > COMPETITIONS_SHOWN ? <p className={styles.foot}>{fa(running.length - COMPETITIONS_SHOWN)} رقابت دیگر هم در جریان است.</p> : null}
    </Panel>
  );
}

/** Open cases by kind, and in each kind by whom they wait for. Each kind opens its own list. */
function Kinds({ source }: { source: Source<Cases> }) {
  const split = source.data ? splitCases(source.data) : null;
  const most = Math.max(1, ...(split?.kinds ?? []).map((entry) => entry.open));
  const share = (n: number) => ({ inlineSize: `${(n / most) * 100}%` });
  return (
    <Panel title="پرونده‌های باز" note={split ? `${fa(split.review + split.applicant)} پرونده در دو وضعیت` : undefined} folds busy={source.state === "loading"}>
      <Stale source={source} />
      {!split ? <Unread source={source} /> : (
        <>
          <ul className={styles.legend} aria-label="پرونده‌های باز در انتظار چه کسی هستند">
            <li data-of="review"><span>منتظر بررسی ما</span><b>{fa(split.review)}</b></li>
            <li data-of="applicant"><span>منتظر اصلاح متقاضی</span><b>{fa(split.applicant)}</b></li>
          </ul>
          <ul className={styles.bars}>
            {split.kinds.map(({ kind, open, review }) => (
              <li key={kind}>
                <Link href={`/identity/kyc/queues?tab=${kind}`} className={styles.bar}>
                  <span>{label(KYC_KIND_LABELS, kind)}</span>
                  <span className={styles.barValue}>{review === null || open === 0 ? `${fa(open)} باز` : `${fa(review)} از ${fa(open)} منتظر بررسی`}</span>
                  <span className={`${styles.track} ${styles.parts}`} aria-hidden="true">
                    {review === null ? <span data-of="both" style={share(open)} /> : (
                      <>{review ? <span data-of="review" style={share(review)} /> : null}{open > review ? <span data-of="applicant" style={share(open - review)} /> : null}</>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {split.kinds.some((entry) => entry.review === null) ? <p className={styles.foot}>با این تعداد پرونده، سهم هر نوع جدا خوانده نمی‌شود.</p> : null}
        </>
      )}
    </Panel>
  );
}

function Recent({ source }: { source: Source<Activity> }) {
  const items = (source.data?.items ?? []).filter((item) => !isLook(item.action));
  const actor = (id: string) => source.data?.actors[id] ?? AUDIT_NOBODY_LABELS[id] ?? "حساب ناشناس";
  return (
    <Panel title="آخرین کارهای ثبت‌شده" more={{ href: "/audit/search", text: "سوابق ممیزی" }} folds busy={source.state === "loading"}>
      <div className={styles.unread}>
        <p role="status">
          {(isStale(source) ? "تازه خوانده نشد؛ آنچه می‌بینید از خواندن قبلی است." : STATE_WORDS[source.state]) ?? (source.data ? "کارهای ۷ روز گذشته، بدون دیدن صفحه‌ها." : "این بخش خودکار خوانده نمی‌شود، چون هر بار خواندن سوابق هم ثبت می‌شود.")}
        </p>
        <ReadButton busy={source.reading} onRead={() => void source.load()}>خواندن سوابق</ReadButton>
      </div>
      {!source.data ? null : items.length === 0 ? <p className={styles.empty}>در آخرین سابقه‌ها، کاری جز دیدن صفحه‌ها نیست.</p> : (
        <ul className={styles.rows}>
          {items.slice(0, ACTIVITY_SHOWN).map((item) => (
            <li key={item.id} className={styles.event}>
              <span className={styles.eventName}>{auditActionLabel(item.action) ?? "رخداد دیگر"}</span>
              <Status tone={AUDIT_STATUS_TONES[item.status] ?? "unsure"}>{AUDIT_STATUS_LABELS[item.status] ?? "نتیجهٔ دیگر"}</Status>
              <span className={styles.sub}><bdi>{actor(item.actorId)}</bdi></span>
              <time className={styles.sub} dateTime={item.at} title={formatAdminDateTime(item.at)}>{formatSince(item.at)}</time>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** The lists of requests start with the oldest one. */
const waitsSince = (list: { requests: Array<{ createdAt: string }> } | null) => (list?.requests[0] ? `قدیمی‌ترین: ${formatSince(list.requests[0].createdAt)}` : "درخواستی منتظر نیست");

/**
 * The dashboard: one sentence on the state of the platform, the counts that lead to work, the work itself, and the
 * condition of the services. Each part shows only what an existing page already reports to the same account.
 */
export function OperationalLanding() {
  const access = useAdminAccess();
  const tree = buildNavTree(accessContextFromSnapshot(access));
  // A failed check of the session hides the board. What was read stays, so that the next good check repeats no recorded read.
  const [known, setKnown] = useState<Pick<typeof access, "permissions" | "isSingletonSuperAdmin"> | null>(null);
  if (access.phase === "ready" && known?.permissions !== access.permissions) setKnown({ permissions: access.permissions, isSingletonSuperAdmin: access.isSingletonSuperAdmin });
  const reach = known ? buildNavTree(accessContextFromSnapshot({ phase: "ready", ...known })) : tree;
  const open = new Set(reach.groups.flatMap((group) => group.items.map((item) => item.id)));
  const board = useDashboard(open);
  const { cases, approvals, pastEnd, competitions, confirmations, privacy, category, config, legal, emails, incidents, scanner, finnotech, activity } = board;

  const work = orderWork([
    ...(cases.data ? caseWork(cases.data) : []), ...(approvals.data ? approvalWork(approvals.data) : []), ...(pastEnd.data ? pastEndWork(pastEnd.data) : []),
    ...(confirmations.data ? confirmationWork(confirmations.data) : []), ...(privacy.data ? privacyWork(privacy.data.requests) : []),
    ...(category.data ? categoryWork(category.data.requests) : []), ...(config.data ? draftWork(config.data) : []), ...(legal.data ? legalWork(legal.data) : []),
  ]);
  const cut = (list: { total: number; requests: unknown[] } | null) => list !== null && list.total > list.requests.length;
  const everyList: Array<WorkList & { source: Source<unknown> }> = [
    { area: "identity", source: cases, cut: cases.data !== null && cases.data.total > cases.data.items.length },
    { area: "market", source: approvals, cut: approvals.data?.more === true }, { area: "market", source: pastEnd, cut: pastEnd.data?.more === true },
    { area: "market", source: confirmations, cut: confirmations.data !== null && confirmations.data.length >= REVIEW_LIST_LIMIT },
    { area: "requests", source: privacy, cut: cut(privacy.data) }, { area: "requests", source: category, cut: cut(category.data) },
    { area: "system", source: config, cut: false }, { area: "system", source: legal, cut: false },
  ];
  const lists = everyList.filter((list) => list.source.state !== "off");

  const services = orderServices([
    { name: "رخدادهای عملیاتی", source: incidents, health: incidents.data && incidentHealth(incidents.data) },
    { name: "متن‌های حقوقی", source: legal, health: legal.data && legalHealth(legal.data) },
    { name: "بررسی بدافزار", source: scanner, health: scanner.data && scannerHealth(scanner.data) },
    { name: "تنظیمات عملیاتی", source: config, health: config.data && configHealth(config.data) },
    { name: "ایمیل ثبت‌نام", source: emails, health: emails.data && emailHealth(emails.data) },
    { name: "فینوتک", source: finnotech, health: finnotech.data && finnotechHealth(finnotech.data) },
  ].filter((entry) => entry.source.state !== "off"));
  const faults = services.flatMap(({ health }) => (health?.tone === "bad" ? [health] : []));

  const overdue = work.filter((item) => item.late);
  const late = overdue.length;
  /** What the sentence counts, one by one. The queue holds the rest of a long list. */
  const urgent = [
    ...faults.map((fault) => ({ id: fault.id, href: fault.href, title: fault.label, state: fault.state })),
    ...overdue.slice(0, LATE_SHOWN).map((item) => ({ id: item.id, href: item.href, title: item.title, state: item.state })),
  ];
  const says = verdict({ all: board.all, lists: lists.map((list) => list.source), faults: faults.length, attention: services.filter(({ health }) => health && health.tone !== "bad" && health.tone !== "good").length,
    late, work: work.length, more: listsState(lists).cut, services: services.some(({ health }) => health) });
  const hasBoard = access.phase === "ready" && board.all.some((source) => source.state !== "off");

  const hasMain = lists.length > 0 || competitions.state !== "off";
  const hasSide = services.length > 0 || cases.state !== "off" || activity.state !== "off";

  const runs = competitions.data?.items ?? [];
  const running = runs.filter((item) => item.status === "open").length;
  const ended = runs.filter((item) => item.status === "ended").length;
  const openCases = confirmations.data?.filter(isOpenCase) ?? [];
  const passed = openCases.filter((item) => item.limitPassedAt).length;
  const oldest = cases.data?.items[0];
  const planned = runs.length - running - ended;
  const runsNote = [running ? `${fa(running)} در جریان` : "", ended ? `${fa(ended)} منتظر نتیجه` : "", planned ? `${fa(planned)} در نوبت شروع` : ""].filter(Boolean).join("، ");

  return (
    <div className={styles.frame}>
      {hasBoard ? (
        <>
          <Heard sources={board.all} />
          <section className={styles.verdict} data-tone={says.tone} aria-label="وضعیت کلی">
            <div className={styles.verdictText} role="status">
              <p className={styles.verdictTitle}>{says.title}</p>
              {says.note ? <p className={styles.verdictNote}>{says.note}</p> : null}
            </div>
            <div className={styles.verdictSide}>
              {board.readAt && says.tone !== "unknown" && says.tone !== "loading" ? <span>خوانده‌شده: <time dateTime={new Date(board.readAt).toISOString()}>{formatAdminDateTime(new Date(board.readAt).toISOString())}</time></span> : null}
              <ReadButton busy={board.reading || says.tone === "loading"} onRead={() => void board.readAgain()}>{board.reading ? "در حال خواندن…" : "خواندن دوباره"}</ReadButton>
            </div>
            {urgent.length ? (
              <ul className={styles.urgent} aria-label="موردهای فوری">
                {urgent.map((item) => (
                  <li key={item.id}><Link href={item.href}><b><bdi>{item.title}</bdi></b><span>{item.state}</span></Link></li>
                ))}
              </ul>
            ) : null}
            {late > LATE_SHOWN ? <p className={styles.verdictNote}>{fa(late - LATE_SHOWN)} کار دیگر با مهلت گذشته در ابتدای فهرست کارهاست.</p> : null}
          </section>

          <ul className={styles.figures} aria-label="شمار کارها">
            {cases.state !== "off" ? (
              <Figure source={cases} name="پرونده‌های منتظر بررسی" href="/identity/kyc/queues?status=under_review" value={cases.data?.total ?? 0} note={oldest ? `قدیمی‌ترین: ${formatSince(oldest.updatedAt)}` : "پرونده‌ای منتظر نیست"} />
            ) : null}
            {approvals.state !== "off" ? (
              <Figure source={approvals} name="فرصت‌های منتظر تأیید" href="/marketplace/opportunities" value={approvals.data?.items.length ?? 0} more={approvals.data?.more}
                late={Boolean(pastEnd.data?.items.length)} note={pastEnd.data?.items.length ? `${fa(pastEnd.data.items.length)} فرصت دیگر منتظر لغو` : approvals.data?.items.length ? null : "فرصتی منتظر نیست"} />
            ) : null}
            {competitions.state !== "off" ? (
              <Figure source={competitions} name="رقابت‌های جاری" href="/marketplace/competitions" value={runs.length} more={competitions.data?.more} note={runsNote || "رقابت جاری نیست"} />
            ) : null}
            {confirmations.state !== "off" ? (
              <Figure source={confirmations} name="بررسی تأیید نتیجه" href="/marketplace/result-confirmations" value={openCases.length} late={passed > 0} note={passed ? `سقف زمان ${fa(passed)} پرونده گذشته` : openCases.length ? "همه در مهلت" : "پروندهٔ بازی نیست"} />
            ) : null}
            {privacy.state !== "off" ? (
              <Figure source={privacy} name="درخواست‌های حریم خصوصی" href="/identity/privacy-requests" value={privacy.data?.total ?? 0} note={waitsSince(privacy.data)} />
            ) : null}
            {category.state !== "off" ? (
              <Figure source={category} name="اصلاح نوع حساب" href="/identity/category-corrections" value={category.data?.total ?? 0} note={waitsSince(category.data)} />
            ) : null}
          </ul>

          {/* The condition of the services comes first, also for a reader of the screen: on a phone it stands above the work. */}
          <div className={styles.board} data-single={!(hasMain && hasSide) || undefined}>
            {services.length ? <div className={styles.health}><Services entries={services} /></div> : null}
            <div className={`${styles.column} ${styles.main}`}>
              {lists.length ? <Work items={work} lists={lists} /> : null}
              {competitions.state !== "off" ? <Running source={competitions} /> : null}
            </div>
            <div className={`${styles.column} ${styles.side}`}>
              {cases.state !== "off" ? <Kinds source={cases} /> : null}
              {activity.state !== "off" ? <Recent source={activity} /> : null}
            </div>
          </div>
        </>
      ) : (
        <section className={styles.access} aria-labelledby="admin-my-access" aria-busy={access.phase === "loading"}>
          <h2 id="admin-my-access" className={styles.panelTitle}>{ADMIN_COPY.accessHeading}</h2>
          {access.phase === "error" ? (
            <>
              <StatusBanner tone="error">{ADMIN_COPY.accessError}</StatusBanner>
              <div>
                <Button variant="secondary" onClick={access.retry} disabled={access.retrying} aria-busy={access.retrying}>
                  {access.retrying ? "در حال تلاش مجدد…" : ADMIN_COPY.retry}
                </Button>
              </div>
            </>
          ) : null}
          {access.phase === "loading" ? <p role="status">{ADMIN_COPY.loadingStatus}</p> : null}
          {access.phase === "ready" && tree.groups.length === 0 ? <p>{ADMIN_COPY.accessEmpty}</p> : null}
          {/* An account whose pages report nothing to this dashboard still finds its way from here. */}
          {tree.groups.length ? (
            <ul className={styles.links}>
              {tree.groups.flatMap((group) => group.items).map((item) => (
                <li key={item.id}><Link href={item.href}>{item.label}</Link><span className={styles.sub}>{item.description}</span></li>
              ))}
            </ul>
          ) : null}
        </section>
      )}
    </div>
  );
}
