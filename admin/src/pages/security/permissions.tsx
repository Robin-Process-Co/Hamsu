import Head from "next/head";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";

type Grant = {
  grantId: string;
  granteeKeycloakUserId: string;
  permissionKey: string;
  grantedByKeycloakUserId: string;
  grantedAt: string;
};

/**
 * Permission-management page (D-129 / D-133 grant path).
 * Singleton super_admin only. Viewing a report does not authorize this page.
 */
export default function PermissionsPage() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [grantableKeys, setGrantableKeys] = useState<string[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [granteeUsername, setGranteeUsername] = useState("");
  const [permissionKey, setPermissionKey] = useState("registration_email_delivery:view");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/rbac/grants");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(
        typeof body.message === "string"
          ? body.message
          : `بارگذاری مجوزها ممکن نشد (${res.status})`,
      );
      setIsSuperAdmin(false);
      return;
    }
    setIsSuperAdmin(true);
    setGrantableKeys((body.grantableKeys as string[]) || []);
    setGrants((body.grants as Grant[]) || []);
    setError(null);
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
      setUsername(me.username);
      setPermissions(Array.isArray(me.permissions) ? me.permissions : []);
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
        setError(
          typeof body.message === "string"
            ? body.message
            : `اعطا ناموفق بود (${res.status})`,
        );
        return;
      }
      setSuccess("مجوز اعطا شد. اثر آن در نشست بعدی / تازه‌سازی مجوز گیرنده اعمال می‌شود.");
      setGranteeUsername("");
      await refresh();
    } catch {
      setError("اعطای مجوز ممکن نشد.");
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
        setError(
          typeof body.message === "string"
            ? body.message
            : `لغو ناموفق بود (${res.status})`,
        );
        return;
      }
      setSuccess("مجوز لغو شد.");
      await refresh();
    } catch {
      setError("لغو مجوز ممکن نشد.");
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
        support="اعطای صریح مجوزهای کاتالوگ (از جمله smtp:manage و registration_email_delivery:view). مشاهده گزارش به‌تنهایی اجازهٔ مدیریت مجوز نمی‌دهد."
        username={username}
        permissions={permissions}
      >
        {loading ? (
          <p>در حال بارگذاری…</p>
        ) : !isSuperAdmin ? (
          <StatusBanner tone="error">
            فقط ابرمدیر یکتا می‌تواند مجوزها را مدیریت کند.
          </StatusBanner>
        ) : (
          <>
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
            <Panel title="اعطای مجوز">
              <form onSubmit={(e) => void onGrant(e)}>
                <TextInput
                  label="نام کاربری ادمین (IdP)"
                  value={granteeUsername}
                  onChange={(e) => setGranteeUsername(e.target.value)}
                  required
                  ltr
                  autoComplete="off"
                />
                <label className={panelStyles.muted} htmlFor="perm-key">
                  کلید مجوز
                </label>
                <select
                  id="perm-key"
                  className="ltr-isolate"
                  dir="ltr"
                  value={permissionKey}
                  onChange={(e) => setPermissionKey(e.target.value)}
                  style={{ display: "block", marginBottom: "1rem", width: "100%" }}
                >
                  {grantableKeys.map((key) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
                </select>
                <Button type="submit" variant="primary" disabled={busy}>
                  اعطا
                </Button>
              </form>
            </Panel>
            <Panel title="مجوزهای فعال">
              {grants.length === 0 ? (
                <p className={panelStyles.body}>مجوز اعطاشده‌ای ثبت نشده است.</p>
              ) : (
                <ul className={panelStyles.body}>
                  {grants.map((g) => (
                    <li key={g.grantId} style={{ marginBottom: "0.75rem" }}>
                      <span className="ltr-isolate" dir="ltr">
                        {g.permissionKey} → {g.granteeKeycloakUserId}
                      </span>{" "}
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void onRevoke(g.grantId)}
                      >
                        لغو
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </AdminShell>
    </>
  );
}
