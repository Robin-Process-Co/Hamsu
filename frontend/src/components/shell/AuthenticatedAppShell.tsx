import { useRouter } from "next/router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { existingPolicySnapshot } from "@/lib/access/capabilities";
import { fetchBrowserSession, isAuthIntegrationError, logoutBrowserSession, type BrowserSession } from "@/lib/auth/api";
import { SessionMeProvider, useSessionMeState } from "@/lib/auth/useSessionMe";
import { filterNavigation, flattenNavigation } from "@/lib/navigation/registry";
import { workspaceFromCategory } from "@/lib/navigation/workspace";
import { MainShellView } from "./MainShellView";

type ShellProps = {
  title: string;
  children: React.ReactNode;
};

/**
 * Authenticated Main PWA shell (live). Navigation comes from the D-137 registry filtered by
 * the existing access policy only, so production shows Dashboard and Verification status plus
 * the Sign out action. Deferred destinations, Admin navigation and role switching never appear.
 * One `session/me` reader is shared with the page through `SessionMeProvider`.
 */
export function AuthenticatedAppShell({ title, children }: ShellProps) {
  const { t } = useTranslation(["dashboard", "navigation"]);
  const router = useRouter();
  const sessionMe = useSessionMeState(true);
  const [session, setSession] = useState<BrowserSession | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await fetchBrowserSession();
        if (!cancelled) setSession(next);
      } catch (err) {
        if (cancelled) return;
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          void router.replace("/auth/login?expired=1");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const category = sessionMe.me?.accountCategory ?? null;
  const workspace = sessionMe.me ? workspaceFromCategory(category) : null;
  const groups = useMemo(
    () => filterNavigation({ access: existingPolicySnapshot(), mode: "live", workspace: workspace?.kind ?? "personal" }),
    [workspace?.kind],
  );

  const [signOutState, setSignOutState] = useState<"idle" | "pending" | "failed">("idle");

  /**
   * Signed-out is shown only after the server confirms the session is gone (TASK 13A). A refused
   * or unconfirmed logout keeps the user here with an alert instead of a false success.
   */
  async function onSignOut() {
    if (signOutState === "pending") return;
    setSignOutState("pending");
    try {
      const current = session ?? (await fetchBrowserSession());
      await logoutBrowserSession(current.csrfToken);
    } catch (err) {
      if (!(isAuthIntegrationError(err) && err.code === "UNAUTHORIZED")) {
        setSignOutState("failed");
        return;
      }
    }
    void router.replace("/auth/login?logged_out=1");
  }

  return (
    <SessionMeProvider value={sessionMe}>
      <MainShellView
        title={title}
        pathname={router.pathname}
        groups={groups}
        workspace={workspace}
        account={{
          email: session?.email ?? sessionMe.me?.email ?? null,
          contextLabel: category ? t(`dashboard:category.${category}`, { defaultValue: category }) : null,
          showVerification: flattenNavigation(groups).some((item) => item.href === "/verification"),
        }}
        onSignOut={() => void onSignOut()}
        signOutPending={signOutState === "pending"}
        signOutError={signOutState === "failed" ? t("navigation:shell.signOutFailed") : null}
        onNavigate={(href) => void router.push(href)}
      >
        {children}
      </MainShellView>
    </SessionMeProvider>
  );
}
