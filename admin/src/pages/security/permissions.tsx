import Head from "next/head";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { FieldGrid, SelectInput, TextInput } from "../../components/ui/Field";
import { Panel, panelStyles } from "../../components/ui/Panel";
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
  const [permissionKey, setPermissionKey] = useState("registration_email_delivery:view");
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
      setSuccess("مجوز اعطا شد. اثر آن در نشست بعدی / تازه‌سازی مجوز گیرنده اعمال می‌شود.");
      setGranteeUsername("");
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
          <p>در حال بارگذاری…</p>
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
          <>
            <Panel title="اعطای مجوز">
              <form className={collection.toolbar} onSubmit={(e) => void onGrant(e)}>
                <FieldGrid>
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
                    requirement="required"
                    value={permissionKey}
                    onChange={(e) => setPermissionKey(e.target.value)}
                    hint={permissionKey}
                  >
                    {grantableKeys.map((key) => (
                      <option key={key} value={key}>
                        {permissionLabel(key)}
                      </option>
                    ))}
                  </SelectInput>
                </FieldGrid>
                <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>
                  اعطای مجوز
                </Button>
              </form>
            </Panel>
            <Panel title="مجوزهای فعال">
              {grants.length === 0 ? (
                <p className={panelStyles.body}>مجوز اعطاشده‌ای ثبت نشده است.</p>
              ) : (
                <div className={collection.tableWrap} role="region" aria-label="جدول مجوزهای فعال" tabIndex={0}>
                  <table className={collection.table}>
                    <caption className="visually-hidden">مجوزهای اعطاشده</caption>
                    <thead>
                      <tr>
                        <th scope="col">مجوز</th>
                        <th scope="col">دریافت‌کننده</th>
                        <th scope="col">تاریخ اعطا</th>
                        <th scope="col">
                          <span className="visually-hidden">اقدام</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {grants.map((g) => (
                        <tr key={g.grantId}>
                          <td>
                            {permissionLabel(g.permissionKey)}
                            <br />
                            <bdi className={`ltr-isolate ${panelStyles.muted}`} dir="ltr">
                              {g.permissionKey}
                            </bdi>
                            {g.effective === false ? (
                              <>
                                <br />
                                <span className={panelStyles.muted}>
                                  این مجوز در فهرست مجوزهای تأییدشده نیست و اعمال نمی‌شود. می‌توانید آن را لغو کنید.
                                </span>
                              </>
                            ) : null}
                          </td>
                          <td>
                            <bdi className="ltr-isolate" dir="ltr">
                              {g.granteeKeycloakUserId}
                            </bdi>
                          </td>
                          <td>{formatAdminDateTime(g.grantedAt)}</td>
                          <td>
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void onRevoke(g.grantId)}
                            >
                              لغو مجوز
                              <span className="visually-hidden"> {permissionLabel(g.permissionKey)}</span>
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </>
        )}
      </AdminShell>
    </>
  );
}
