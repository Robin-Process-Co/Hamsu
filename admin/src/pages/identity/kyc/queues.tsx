import Head from "next/head";
import Link from "next/link";
import Router, { useRouter } from "next/router";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { TextInput } from "../../../components/ui/Field";
import filters from "../../../components/ui/FilterBar.module.css";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { formatSince } from "../../../lib/admin-date";
import { leaveForSession } from "../../../lib/admin-command";
import { usePageTab } from "../../../lib/use-page-tab";
import {
  KYC_KIND_LABELS,
  KYC_STATUS_LABELS,
  formatAdminTs,
  label,
} from "../../../lib/kyc-labels";
import styles from "../../../components/ui/Collection.module.css";

type QueueItem = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  applicantName: string | null;
  emailMasked: string;
  createdAt: string;
  updatedAt: string;
  /** One reviewer has approved; the case waits for a different one. */
  awaitingSecondApproval?: boolean;
  /** Listed as a test account now or before (D-362). */
  syntheticTest?: boolean;
};

const KINDS = ["iranian_individual_kyc", "company_kyb", "ceo_kyc", "authority"] as const;
const KIND_TABS = ["all", ...KINDS] as const;
type KindTab = (typeof KIND_TABS)[number];
const PAGE_SIZES = [25, 50, 100];
const STATUSES = [
  { value: "", label: "همهٔ پرونده‌های باز" },
  { value: "under_review", label: KYC_STATUS_LABELS.under_review },
  { value: "correction_required", label: KYC_STATUS_LABELS.correction_required },
  { value: "approved", label: KYC_STATUS_LABELS.approved },
] as const;
const CASE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default function KycQueuesPage() {
  const [kindTab, selectKindTab] = usePageTab<KindTab>(KIND_TABS, "all");
  const kind = kindTab === "all" ? "" : kindTab;
  const [caseId, setCaseId] = useState("");
  const [caseIdError, setCaseIdError] = useState<string | null>(null);
  // The chosen status stands in the address, so that a link can open one of these lists. Null: the address is not read yet.
  const router = useRouter();
  const addressKnown = router.isReady;
  const asked = router.query.status;
  const [status, setStatus] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState("");
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (addressKnown) setStatus(STATUSES.find((option) => option.value === asked)?.value ?? "");
  }, [addressKnown, asked]);

  function chooseStatus(next: string) {
    setOffset(0);
    setStatus(next);
    const { status: _earlier, ...query } = Router.query;
    void Router.replace({ pathname: Router.pathname, query: next ? { ...query, status: next } : query }, undefined, { shallow: true, scroll: false });
  }

  const load = useCallback(async () => {
    if (status === null) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (kind) params.set("kind", kind);
    if (status) params.set("status", status);
    if (appliedId) params.set("caseId", appliedId);
    try {
      const res = await fetch(`/api/identity/kyc/queues?${params}`);
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) {
        leaveForSession();
        window.location.assign("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (!res.ok) {
        setError(`خواندن فهرست پرونده‌ها ممکن نشد (${res.status}).`);
        setItems([]);
        setTotal(0);
        return;
      }
      setItems(body.items || []);
      setTotal(Number(body.total) || 0);
      setCounts(body.counts || {});
    } catch {
      setError("سرویس صف بررسی در دسترس نیست.");
    } finally {
      setLoading(false);
    }
  }, [status, appliedId, kind, limit, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  function onApply(event: FormEvent) {
    event.preventDefault();
    const id = caseId.trim();
    if (id && !CASE_ID.test(id)) {
      setCaseIdError("شناسهٔ کامل پرونده را وارد کنید؛ ۳۶ نویسه با خط تیره.");
      return;
    }
    setCaseIdError(null);
    setOffset(0);
    setAppliedId(id);
  }

  const pageEnd = Math.min(offset + items.length, total);

  return (
    <>
      <Head>
        <title>بررسی پرونده‌ها · همسو ادمین</title>
      </Head>
      <AdminShell title="بررسی پرونده‌ها" support="پرونده‌ای که مدت بیشتری بدون تغییر مانده، اول می‌آید.">
        {denied ? <StatusBanner tone="error">مجوز دسترسی به صف‌های بررسی موجود نیست.</StatusBanner> : null}
        {!denied ? (
          <>
            <Tabs
              items={KIND_TABS.map((id) => ({
                id,
                label: id === "all" ? "همه" : KYC_KIND_LABELS[id],
                count: id === "all" ? null : counts[id] ?? null,
              }))}
              value={kindTab}
              onChange={(next) => {
                setOffset(0);
                selectKindTab(next);
              }}
              label="نوع پرونده"
              idBase="kyc-queue"
            />
            <TabPanel idBase="kyc-queue" id={kindTab} active className={styles.tabPanel}>
              <div className={filters.bar}>
                <fieldset className={filters.choices}>
                  <legend className="visually-hidden">وضعیت پرونده</legend>
                  {STATUSES.map((option) => (
                    <label key={option.value} className={filters.choice}>
                      <input
                        type="radio"
                        name="kyc-status"
                        checked={(status ?? "") === option.value}
                        onChange={() => chooseStatus(option.value)}
                      />
                      <span>{option.label}</span>
                    </label>
                  ))}
                </fieldset>
                <form className={filters.search} onSubmit={onApply} noValidate>
                  <TextInput
                    label="شناسهٔ پرونده"
                    hideLabel
                    placeholder="شناسهٔ پرونده"
                    value={caseId}
                    error={caseIdError}
                    onChange={(e) => setCaseId(e.target.value)}
                    ltr
                  />
                  <Button type="submit" variant="secondary">پیدا کردن</Button>
                </form>
              </div>
              {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
              {loading ? (
                <p role="status">در حال بارگذاری…</p>
              ) : error ? null : items.length === 0 ? (
                <p>{appliedId ? "پرونده‌ای با این شناسه در این صف نیست." : "پرونده‌ای در این صف نیست."}</p>
              ) : (
                <div className={records.wrap} role="region" aria-label="جدول پرونده‌های صف" tabIndex={0}>
                  <table className={records.table} role="table">
                    <thead role="rowgroup">
                      <tr role="row">
                        <th role="columnheader" scope="col">متقاضی</th>
                        <th role="columnheader" scope="col">نوع پرونده</th>
                        <th role="columnheader" scope="col">وضعیت</th>
                        <th role="columnheader" scope="col">آخرین تغییر</th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {items.map((row) => (
                        <tr role="row" key={row.verificationCaseId} className={records.row}>
                          <td role="cell">
                            <Link className={records.name} href={`/identity/kyc/cases/${row.verificationCaseId}`}>
                              {row.applicantName || "نام ثبت نشده"}
                            </Link>
                            <span className={records.sub}>
                              <bdi dir="ltr">{row.emailMasked}</bdi>
                            </span>
                            {row.syntheticTest ? <span className={records.sub}>حساب آزمایشی</span> : null}
                          </td>
                          <td role="cell">{label(KYC_KIND_LABELS, row.caseKind)}</td>
                          <td role="cell">
                            <Status tone={row.status === "approved" ? "good" : row.status === "correction_required" ? "unsure" : "wait"}>
                              {label(KYC_STATUS_LABELS, row.status)}
                            </Status>
                            {row.awaitingSecondApproval ? <span className={records.sub}>منتظر تأیید بازبین دوم</span> : null}
                          </td>
                          <td role="cell">
                            {formatSince(row.updatedAt)}
                            <span className={records.sub}>{formatAdminTs(row.updatedAt)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className={filters.foot}>
                <span>
                  {total === 0
                    ? "۰ پرونده"
                    : `${(offset + 1).toLocaleString("fa-IR")} تا ${pageEnd.toLocaleString("fa-IR")} از ${total.toLocaleString("fa-IR")} پرونده`}
                </span>
                {total > PAGE_SIZES[0] ? (
                  <>
                    <label>
                      تعداد در صفحه{" "}
                      <select
                        value={limit}
                        onChange={(e) => {
                          setLimit(Number(e.target.value));
                          setOffset(0);
                        }}
                      >
                        {PAGE_SIZES.map((size) => (
                          <option key={size} value={size}>
                            {size.toLocaleString("fa-IR")}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className={filters.pages}>
                      <Button variant="secondary" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - limit))}>
                        قبلی
                      </Button>
                      <Button variant="secondary" disabled={offset + limit >= total || loading} onClick={() => setOffset(offset + limit)}>
                        بعدی
                      </Button>
                    </div>
                  </>
                ) : null}
              </div>
            </TabPanel>
          </>
        ) : null}
      </AdminShell>
    </>
  );
}
