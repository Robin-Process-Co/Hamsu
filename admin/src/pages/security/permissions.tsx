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

type Grant = {
  grantId: string;
  granteeKeycloakUserId: string;
  permissionKey: string;
  grantedByKeycloakUserId: string;
  grantedAt: string;
  /** False when the stored key may not be held through a grant; such a row grants nothing. */
  effective?: boolean;
};

/** Persian names for the grantable catalog keys; the key itself stays visible as secondary text. */
const PERMISSION_LABELS: Record<string, string> = {
  "smtp:manage": "مدیریت تنظیمات ایمیل",
  "registration_email_delivery:view": "مشاهدهٔ گزارش ارسال ایمیل",
  "finnotech:manage": "مدیریت تنظیمات فین‌تک",
  "identity:users:view": "مشاهدهٔ کاربران",
  "identity:organizations:view": "مشاهدهٔ شرکت‌ها",
  "kyc:queue:view": "مشاهدهٔ پرونده‌های احراز هویت",
  "kyc:preliminary:review": "بررسی اولیهٔ پرونده‌ها",
  "config:view": "مشاهدهٔ پیکربندی عملیاتی",
  "config:manage": "تهیهٔ پیش‌نویس پیکربندی",
  "config:approve": "تأیید پیش‌نویس پیکربندی",
  "config:publish": "انتشار پیکربندی",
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
        support="اعطا و لغو مجوزهای حساب‌های ادمین."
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
