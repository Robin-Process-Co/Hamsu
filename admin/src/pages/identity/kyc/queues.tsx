import Head from "next/head";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { TextInput } from "../../../components/ui/Field";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import {
  KYC_KIND_LABELS,
  KYC_STATUS_LABELS,
  formatAdminTs,
  label,
} from "../../../lib/kyc-labels";
import styles from "../parties/parties.module.css";

type QueueItem = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  applicantName: string | null;
  emailMasked: string;
  createdAt: string;
  updatedAt: string;
};

const KINDS = ["iranian_individual_kyc", "company_kyb", "ceo_kyc", "authority"];
const PAGE_SIZES = [25, 50, 100];

export default function KycQueuesPage() {
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [caseId, setCaseId] = useState("");
  const [applied, setApplied] = useState({ kind: "", status: "", caseId: "" });
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (applied.kind) params.set("kind", applied.kind);
    if (applied.status) params.set("status", applied.status);
    if (applied.caseId) params.set("caseId", applied.caseId);
    try {
      const res = await fetch(`/api/identity/kyc/queues?${params}`);
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : `بارگذاری ممکن نشد (${res.status})`);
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
  }, [applied, limit, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  function onApply(event: FormEvent) {
    event.preventDefault();
    setOffset(0);
    setApplied({ kind, status, caseId: caseId.trim() });
  }

  const pageEnd = Math.min(offset + items.length, total);

  return (
    <>
      <Head>
        <title>صف‌های احراز هویت · همسو ادمین</title>
      </Head>
      <AdminShell
        title="صف‌های احراز هویت"
        support="پرونده‌های در انتظار بررسی یا اصلاح. تأیید هویت به‌معنای صلاحیت مشارکت نیست."
      >
        {denied ? <StatusBanner tone="error">مجوز دسترسی به صف‌های بررسی موجود نیست.</StatusBanner> : null}
        {error && !denied ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {!denied ? (
          <>
            <div className={styles.tabs} role="tablist" aria-label="صف">
              <button
                type="button"
                role="tab"
                className={styles.tab}
                aria-selected={applied.kind === ""}
                onClick={() => {
                  setKind("");
                  setOffset(0);
                  setApplied((a) => ({ ...a, kind: "" }));
                }}
              >
                همه
              </button>
              {KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  className={styles.tab}
                  aria-selected={applied.kind === k}
                  onClick={() => {
                    setKind(k);
                    setOffset(0);
                    setApplied((a) => ({ ...a, kind: k }));
                  }}
                >
                  {KYC_KIND_LABELS[k]} ({(counts[k] ?? 0).toLocaleString("fa-IR")})
                </button>
              ))}
            </div>
            <Panel title="پرونده‌ها">
              <form className={styles.toolbar} onSubmit={onApply}>
                <div className={styles.filters}>
                  <label>
                    وضعیت
                    <select value={status} onChange={(e) => setStatus(e.target.value)}>
                      <option value="">در بررسی و نیاز به اصلاح</option>
                      <option value="under_review">در بررسی</option>
                      <option value="correction_required">نیاز به اصلاح</option>
                    </select>
                  </label>
                  <TextInput
                    label="شناسه پرونده"
                    hint="شناسه کامل پرونده (UUID)"
                    value={caseId}
                    onChange={(e) => setCaseId(e.target.value)}
                    ltr
                  />
                  <label>
                    اندازه صفحه
                    <select
                      value={limit}
                      onChange={(e) => {
                        setLimit(Number(e.target.value));
                        setOffset(0);
                      }}
                    >
                      {PAGE_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <Button type="submit" variant="primary">
                  اعمال
                </Button>
              </form>
              {loading ? (
                <p role="status">در حال بارگذاری…</p>
              ) : items.length === 0 ? (
                <p className={panelStyles.body}>پرونده‌ای در این صف نیست.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>پرونده</th>
                        <th>نوع</th>
                        <th>وضعیت</th>
                        <th>متقاضی</th>
                        <th>ایمیل</th>
                        <th>آخرین تغییر</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((row) => (
                        <tr key={row.verificationCaseId}>
                          <td className="ltr-isolate" dir="ltr">
                            <Link href={`/identity/kyc/cases/${row.verificationCaseId}`}>
                              {row.verificationCaseId.slice(0, 8)}
                            </Link>
                          </td>
                          <td>{label(KYC_KIND_LABELS, row.caseKind)}</td>
                          <td>{label(KYC_STATUS_LABELS, row.status)}</td>
                          <td>{row.applicantName || "ثبت نشده"}</td>
                          <td className="ltr-isolate" dir="ltr">
                            {row.emailMasked}
                          </td>
                          <td>{formatAdminTs(row.updatedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className={styles.pager}>
                <span>
                  {total === 0
                    ? "۰ مورد"
                    : `${(offset + 1).toLocaleString("fa-IR")}–${pageEnd.toLocaleString("fa-IR")} از ${total.toLocaleString("fa-IR")}`}
                </span>
                <Button variant="secondary" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - limit))}>
                  قبلی
                </Button>
                <Button variant="secondary" disabled={offset + limit >= total || loading} onClick={() => setOffset(offset + limit)}>
                  بعدی
                </Button>
              </div>
            </Panel>
          </>
        ) : null}
      </AdminShell>
    </>
  );
}
