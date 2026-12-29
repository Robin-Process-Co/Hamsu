import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { readUnauthenticated } from "../../lib/admin-command";
import { formatAdminDateTime, formatSince } from "../../lib/admin-date";
import { ADMIN_COPY, accessContextFromSnapshot, buildNavTree } from "../../lib/admin-nav";
import type { ConfigOverview } from "../../lib/config-types";
import { KYC_KIND_LABELS, label } from "../../lib/kyc-labels";
import { useAdminAccess } from "../../lib/use-admin-access";
import { Button } from "../ui/Button";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";
import styles from "./OperationalLanding.module.css";

type Queue = {
  items: Array<{ verificationCaseId: string; caseKind: string; applicantName: string | null; updatedAt: string }>;
  total: number;
  counts: Record<string, number>;
};
type Deliveries = { items: Array<{ attemptedAt: string; status: string }> };

const SHOWN = 6;
const fa = (n: number) => n.toLocaleString("fa-IR");

/** One read when the page opens. Reading the case list is recorded, so it is never repeated by itself. */
function useRead<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 401) return readUnauthenticated();
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as T);
    } catch {
      setFailed(true);
    }
  }, [url]);
  useEffect(() => void read(), [read]);
  return { data, failed, read };
}

/** A part of the dashboard that answers for itself: its failure hides nothing else. */
function Work<T>(props: { id: string; title: string; url: string; children: (data: T) => ReactNode }) {
  const { data, failed, read } = useRead<T>(props.url);
  return (
    <section className={styles.work} aria-labelledby={props.id} aria-busy={!data && !failed}>
      <h2 id={props.id} className={styles.heading}>{props.title}</h2>
      {data ? (
        props.children(data)
      ) : failed ? (
        <>
          <p className={styles.text}>خواندن این بخش ممکن نشد.</p>
          <div>
            <Button variant="secondary" onClick={() => void read()}>{ADMIN_COPY.retry}</Button>
          </div>
        </>
      ) : (
        <p className={styles.text} role="status">در حال خواندن…</p>
      )}
    </section>
  );
}

function Cases({ total, items, counts }: Queue) {
  const returned = Math.max(0, Object.values(counts).reduce((sum, n) => sum + n, 0) - total);
  const oldest = items[0];
  return (
    <>
      <p className={styles.text}>
        {oldest
          ? `${fa(total)} پرونده منتظر بررسی است. آخرین تغییر قدیمی‌ترین آن‌ها ${formatSince(oldest.updatedAt)} بوده است.`
          : "پرونده‌ای منتظر بررسی نیست."}
        {returned > 0 ? ` ${fa(returned)} پروندهٔ دیگر منتظر اصلاح متقاضی است.` : ""}
      </p>
      {oldest ? (
        <ul className={styles.rows}>
          {items.slice(0, SHOWN).map((item) => (
            <li key={item.verificationCaseId}>
              <Link className={styles.row} href={`/identity/kyc/cases/${item.verificationCaseId}`}>
                <span className={styles.name}>{item.applicantName || "نام ثبت نشده"}</span>
                <span className={styles.kind}>{label(KYC_KIND_LABELS, item.caseKind)}</span>
                <span className={styles.since}>{formatSince(item.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <Link className={styles.more} href="/identity/kyc/queues">همهٔ پرونده‌ها</Link>
    </>
  );
}

function Drafts({ drafts, settings }: ConfigOverview) {
  const names = new Map(settings.map((setting) => [setting.key, setting.labelFa]));
  const open = [
    ...drafts.filter((d) => d.status === "pending_approval").map((d) => ({ ...d, text: "منتظر تأیید", tone: "wait" as const })),
    ...drafts.filter((d) => d.status === "approved" && d.approvalValid).map((d) => ({ ...d, text: "تأییدشده، منتظر انتشار", tone: "good" as const })),
  ];
  return (
    <>
      {open.length ? (
        <ul className={styles.rows}>
          {open.slice(0, SHOWN).map((draft) => (
            <li key={draft.draftId} className={styles.entry}>
              <span className={styles.name}>{names.get(draft.settingKey) ?? "تنظیم بدون نام"}</span>
              <Status tone={draft.tone}>{draft.text}</Status>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.text}>تغییری منتظر تأیید یا انتشار نیست.</p>
      )}
      <Link className={styles.more} href="/system/configuration?tab=drafts">
        {open.length > SHOWN ? `همهٔ ${fa(open.length)} پیش‌نویس` : "پیش‌نویس‌های تنظیمات"}
      </Link>
    </>
  );
}

function Emails({ items }: Deliveries) {
  const failed = items.filter((item) => item.status !== "smtp_accepted");
  return (
    <>
      <p className={styles.text}>
        {items.length === 0
          ? "هنوز ایمیلی ارسال نشده است."
          : failed.length === 0
            ? `${fa(items.length)} ارسال آخر بدون خطا بوده است.`
            : `${fa(failed.length)} ارسال از ${fa(items.length)} ارسال آخر ناموفق بوده است؛ آخرین بار ${formatAdminDateTime(failed[0].attemptedAt)}.`}
      </p>
      <Link className={styles.more} href="/communications/registration-email-delivery">گزارش ارسال ایمیل</Link>
    </>
  );
}

/**
 * Operational landing: first the work that waits, then every section this account may open. Each
 * part shows only what an existing page of the panel already reports to the same account.
 */
export function OperationalLanding() {
  const access = useAdminAccess();
  const tree = buildNavTree(accessContextFromSnapshot(access));
  const open = new Set(tree.groups.flatMap((group) => group.items.map((item) => item.id)));
  const hasWorkspaces = tree.groups.length > 0;
  const aside = open.has("config") || open.has("registration-email-delivery");

  return (
    <>
      {open.has("kyc-queues") || aside ? (
        <div className={styles.frame}>
        <div className={styles.board}>
          {open.has("kyc-queues") ? (
            <Work<Queue> id="work-cases" title="پرونده‌های احراز هویت" url="/api/identity/kyc/queues?status=under_review&limit=25">
              {Cases}
            </Work>
          ) : null}
          {aside ? (
            <div className={styles.aside}>
              {open.has("config") ? (
                <Work<ConfigOverview> id="work-drafts" title="تغییر تنظیمات سامانه" url="/api/config/overview">{Drafts}</Work>
              ) : null}
              {open.has("registration-email-delivery") ? (
                <Work<Deliveries> id="work-emails" title="ایمیل‌های ثبت‌نام" url="/api/communications/registration-email-delivery?limit=25">{Emails}</Work>
              ) : null}
            </div>
          ) : null}
        </div>
        </div>
      ) : null}
      <section className={styles.sections} aria-labelledby="admin-my-access" aria-busy={access.phase === "loading"}>
        <h2 id="admin-my-access" className={styles.heading}>{ADMIN_COPY.accessHeading}</h2>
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
        {access.phase === "loading" ? <p className={styles.text} role="status">{ADMIN_COPY.loadingStatus}</p> : null}
        {access.phase === "ready" && !hasWorkspaces ? <p className={styles.text}>{ADMIN_COPY.accessEmpty}</p> : null}
        {hasWorkspaces ? (
          <div className={styles.groups}>
            {tree.groups.map((group) => (
              <div key={group.id}>
                <h3 className={styles.group}>{group.label}</h3>
                <ul className={styles.links}>
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <Link href={item.href} className={styles.link}>{item.label}</Link>
                      <span className={styles.about}>{item.description}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </>
  );
}
