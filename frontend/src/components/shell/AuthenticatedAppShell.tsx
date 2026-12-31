import { useRouter } from "next/router";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "next-i18next/pages";
import { existingPolicySnapshot } from "@/lib/access/capabilities";
import { fetchBrowserSession, isAuthIntegrationError, logoutBrowserSession, type BrowserSession } from "@/lib/auth/api";
import {
  announceSignOut, askForReview, listenForSignOut, noteSession, refreshHeldPage, releaseHold, sessionEnded, signInPath, useHoldPhase,
  useSignInRedirect,
} from "@/lib/auth/sessionHold";
import { SessionMeProvider, useSessionMeState } from "@/lib/auth/useSessionMe";
import { useLeaveGuard } from "@/lib/ui/usePageTab";
import { filterNavigation, flattenNavigation } from "@/lib/navigation/registry";
import { workspaceFromCategory } from "@/lib/navigation/workspace";
import { LegalDueNotice } from "./LegalDueNotice";
import { MainShellView } from "./MainShellView";
import { SessionHoldNotice } from "./SessionHoldNotice";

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
  const { t } = useTranslation(["dashboard", "navigation", "common"]);
  const router = useRouter();
  const sessionMe = useSessionMeState(true);
  const [session, setSession] = useState<BrowserSession | null>(null);

  // `router` is meant here: it changes with every tab, filter and link the user opens, and this read counts
  // as their activity. Without it a session would end after 30 minutes of reading on one page.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await fetchBrowserSession();
        if (!cancelled) setSession(next);
      } catch (err) {
        if (cancelled) return;
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          sessionEnded();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  // Typed text belongs to one account: when another account answers, the page starts again empty.
  const accountId = sessionMe.me?.userAccountId ?? null;
  useEffect(() => {
    if (accountId) noteSession(true);
  }, [accountId]);
  const [owner, setOwner] = useState<{ id: string | null; round: number }>({ id: null, round: 0 });
  if (accountId && accountId !== owner.id) setOwner({ id: accountId, round: owner.id ? owner.round + 1 : owner.round });
  const discardPage = useCallback(() => setOwner((prev) => ({ ...prev, round: prev.round + 1 })), []);
  // Also when the page is left: a hold never outlives the page it belongs to.
  useEffect(() => () => releaseHold(), [owner.round]);

  /** After a sign-out nothing typed remains, so no form can ask to stay either. */
  const [signedOut, setSignedOut] = useState(false);
  const leaveSignedOut = useCallback(() => {
    flushSync(() => setSignedOut(true));
    releaseHold();
    noteSession(false);
    void router.replace("/auth/login?logged_out=1");
  }, [router]);

  useLeaveGuard(t("common:leavePrompt"));

  const hold = useHoldPhase();
  const [resuming, setResuming] = useState(false);
  const [resumeFailed, setResumeFailed] = useState(false);
  useSignInRedirect(useCallback(() => void router.replace(signInPath()), [router]));
  useEffect(() => listenForSignOut(leaveSignedOut), [leaveSignedOut]);

  /** The user says they signed in again: same account and fresh state, or the page stays held. */
  async function resume() {
    if (resuming) return;
    setResuming(true);
    setResumeFailed(false);
    const known = owner.id;
    const me = await sessionMe.reload();
    if (me && !known) discardPage(); // the account that typed the text was never read
    if (me && me.userAccountId === known) {
      try {
        setSession(await fetchBrowserSession());
        if (await refreshHeldPage()) askForReview();
        else setResumeFailed(true);
      } catch {
        setResumeFailed(true);
      }
    }
    if (!me) setResumeFailed(true);
    setResuming(false);
  }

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
    announceSignOut();
    leaveSignedOut();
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
        {hold !== "none" ? (
          <SessionHoldNotice phase={hold} busy={resuming} failed={resumeFailed} onResume={() => void resume()} onConfirm={releaseHold} />
        ) : null}
        <LegalDueNotice accountId={accountId} />
        <Fragment key={owner.round}>{signedOut ? null : children}</Fragment>
      </MainShellView>
    </SessionMeProvider>
  );
}
