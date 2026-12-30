import Head from "next/head";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { SelectInput, TextInput } from "../../components/ui/Field";
import { RecordSection, Split } from "../../components/ui/Record";
import records from "../../components/ui/Records.module.css";
import { StatusBanner } from "../../components/ui/StatusBanner";
import collection from "../../components/ui/Collection.module.css";
import { formatAdminDateTime } from "../../lib/admin-date";
import { PERMISSION_LABELS, grantErrorMessage } from "../../lib/admin-labels";
import { PANEL_OUTCOME_UNKNOWN, panelWriteError } from "../../lib/panel-write";

type Grant = {
  grantId: string;
  granteeKeycloakUserId: string;
  permissionKey: string;
  grantedByKeycloakUserId: string;
  grantedAt: string;
  /** False when the stored key may not be held through a grant; such a row grants nothing. */
  effective?: boolean;
};

function permissionLabel(key: string): string {
  return PERMISSION_LABELS[key] ?? key;
}

/** Revoking asks once more in its own row: the button stands in a list where the next row is close. */
function Revoke(props: { name: string; busy: boolean; onRevoke: () => void }) {
  const [asked, setAsked] = useState(false);
  const wasAsked = useRef(false);
  const ask = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The focus goes to the question, and back to the button when the question is dropped.
    if (asked) ask.current?.querySelector("button")?.focus();
    else if (wasAsked.current) start.current?.querySelector("button")?.focus();
    wasAsked.current = asked;
  }, [asked]);
  const name = <span className="visually-hidden"> {props.name}</span>;
  return asked ? (
    <div ref={ask} className={records.confirm} role="group" aria-label={`لغو مجوز ${props.name}`}>
      <Button variant="ghost" onClick={() => setAsked(false)}>انصراف</Button>
      <Button variant="danger" disabled={props.busy} onClick={() => { setAsked(false); props.onRevoke(); }}>لغو شود{name}</Button>
    </div>
  ) : (
    <div ref={start}>
      <Button variant="ghost" disabled={props.busy} onClick={() => setAsked(true)}>لغو مجوز{name}</Button>
    </div>
  );
}

/**
 * Permission-management page (D-129 / D-133 grant path).
 * Singleton super_admin only. Viewing a report does not authorize this page.
 */
export default function PermissionsPage() {
  const router = useRouter();
  /** Whether the present list is on screen. Without it no change is offered. */
  const [listed, setListed] = useState(false);
  const [grantableKeys, setGrantableKeys] = useState<string[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [granteeUsername, setGranteeUsername] = useState("");
  const [permissionKey, setPermissionKey] = useState("");
  /** About a command. A list that could not be read has its own message and never replaces this one. */
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/rbac/grants").catch(() => null);
    const body = (await res?.json().catch(() => null)) ?? {};
    if (!res?.ok) {
      setListError(grantErrorMessage(body.code === "COMMAND_OUTCOME_UNKNOWN" ? null : body.code, `بارگذاری مجوزها ممکن نشد${res ? ` (${res.status})` : ""}.`));
      setListed(false);
      return;
    }
    setListed(true);
    setGrantableKeys((body.grantableKeys as string[]) || []);
    setGrants((body.grants as Grant[]) || []);
    setListError(null);
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state !== "active") {
        void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
        return;
      }
      await refresh();
      setLoading(false);
    })();
  }, [router, refresh]);

  async function onGrant(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/rbac/grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          granteeUsername: granteeUsername.trim(),
          permissionKey,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(grantErrorMessage(body.code, panelWriteError(res.status, null, `درخواست پذیرفته نشد (${res.status}).`)));
        await refresh();
        return;
      }
      setSuccess("مجوز اعطا شد. گیرنده پس از ورود بعدی یا تازه‌شدن مجوزهایش آن را خواهد داشت.");
      setGranteeUsername("");
      setPermissionKey("");
      await refresh();
    } catch {
      setError(PANEL_OUTCOME_UNKNOWN);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function onRevoke(grantId: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(
        `/api/rbac/grants?grantId=${encodeURIComponent(grantId)}`,
        { method: "DELETE" },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(grantErrorMessage(body.code, panelWriteError(res.status, null, `درخواست پذیرفته نشد (${res.status}).`)));
        await refresh();
        return;
      }
      setSuccess("مجوز لغو شد.");
      await refresh();
    } catch {
      setError(PANEL_OUTCOME_UNKNOWN);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>مدیریت مجوزها · همسو ادمین</title>
      </Head>
      <AdminShell
        title="مدیریت مجوزها"
        support="اعطا و لغو مجوزهای حساب‌های ادمین."
      >
        {loading ? (
          <p role="status">در حال بارگذاری…</p>
        ) : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
        {listError ? (
          <>
            <StatusBanner tone="error">{listError}</StatusBanner>
            <div>
              <Button variant="secondary" onClick={() => void refresh()}>خواندن دوبارهٔ فهرست</Button>
            </div>
          </>
        ) : null}
        {!listed ? null : (
          <Split
            formTitle="اعطای مجوز"
            form={
              <form className={collection.toolbar} onSubmit={(e) => void onGrant(e)}>
                <TextInput
                  id="grant-username"
                  label="نام کاربری ادمین"
                  requirement="required"
                  value={granteeUsername}
                  onChange={(e) => setGranteeUsername(e.target.value)}
                  required
                  ltr
                  autoComplete="off"
                />
                <SelectInput
                  id="perm-key"
                  label="مجوز"
                  hint={permissionKey === "kyc:decide" ? "دارندهٔ این مجوز جزئیات پرونده‌ها را می‌بیند، آن‌ها را به‌طور نهایی تأیید یا رد می‌کند، نمایندهٔ شرکت را فعال یا غیرفعال می‌کند و می‌تواند ویدئوی تازه بخواهد. تصمیم ثبت‌شده قابل بازگشت نیست. برای دیدن فهرست پرونده‌ها، مجوز «مشاهدهٔ پرونده‌های احراز هویت» هم لازم است." : undefined}
                  requirement="required"
                  value={permissionKey}
                  onChange={(e) => setPermissionKey(e.target.value)}
                  required
                >
                  <option value="">انتخاب کنید</option>
                  {grantableKeys.map((key) => (
                    <option key={key} value={key}>
                      {permissionLabel(key)}
                    </option>
                  ))}
                </SelectInput>
                <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>
                  اعطای مجوز
                </Button>
              </form>
            }
          >
            <RecordSection title="مجوزهای فعال">
              {grants.length === 0 ? (
                <p>مجوز اعطاشده‌ای ثبت نشده است.</p>
              ) : (
                <div className={records.wrap} role="region" aria-label="جدول مجوزهای فعال" tabIndex={0}>
                  <table className={records.table} role="table">
                    <thead role="rowgroup">
                      <tr role="row">
                        <th role="columnheader" scope="col">مجوز</th>
                        <th role="columnheader" scope="col">دریافت‌کننده</th>
                        <th role="columnheader" scope="col">زمان اعطا</th>
                        <th role="columnheader" scope="col">
                          <span className="visually-hidden">اقدام</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {grants.map((g) => (
                        <tr role="row" key={g.grantId} className={records.row}>
                          <td role="cell">
                            <span className={records.title}>{permissionLabel(g.permissionKey)}</span>
                            {g.effective === false ? (
                              <span className={records.sub}>این مجوز در فهرست مجوزهای تأییدشده نیست و اعمال نمی‌شود. می‌توانید آن را لغو کنید.</span>
                            ) : null}
                          </td>
                          <td role="cell"><bdi dir="ltr">{g.granteeKeycloakUserId}</bdi></td>
                          <td role="cell">{formatAdminDateTime(g.grantedAt)}</td>
                          <td role="cell">
                            <Revoke name={permissionLabel(g.permissionKey)} busy={busy} onRevoke={() => void onRevoke(g.grantId)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </RecordSection>
          </Split>
        )}
      </AdminShell>
    </>
  );
}
