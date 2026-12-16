import { useEffect, useState } from "react";
import { useRouter } from "next/router";

export type AdminMe = {
  username: string | null;
  permissions: string[];
  isSuperAdmin: boolean;
  loading: boolean;
  error: string | null;
};

/**
 * Shared Admin session bootstrap for operational pages (active session required).
 */
export function useAdminSession(): AdminMe {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
      setUsername(typeof me.username === "string" ? me.username : null);
      setPermissions(Array.isArray(me.permissions) ? me.permissions : []);
      setIsSuperAdmin(Boolean(me.isSuperAdmin));
      setError(null);
      setLoading(false);
    })().catch(() => {
      setError("بارگذاری نشست ممکن نشد.");
      setLoading(false);
    });
  }, [router]);

  return { username, permissions, isSuperAdmin, loading, error };
}
