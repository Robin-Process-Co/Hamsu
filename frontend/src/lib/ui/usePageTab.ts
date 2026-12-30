import { useRouter } from "next/router";
import { useCallback, useEffect, useRef } from "react";
import { hasUnguardedText } from "@/lib/auth/sessionHold";
import { parseTabParam, tabIds } from "./tabs";

/**
 * Selected tab kept in a validated `?tab=` query value, so refresh, back and forward keep the view.
 * Only the tab id goes into the URL, never form values.
 *
 * `anchors` names the tab of each in-page target. A link to `#my-offer`, from this page or another
 * one, opens the tab that holds it before the page scrolls there. `loaded` is false while the page
 * has no panels yet.
 */
export function usePageTab<T extends string>(
  allowed: readonly T[], fallback: T, idBase: string, anchors: Readonly<Record<string, T>> = {}, loaded = true,
): [T, (next: T) => void] {
  const router = useRouter();
  const current = parseTabParam(router.query?.tab, allowed, fallback);

  const go = useCallback(
    (next: T, how: "push" | "replace") => {
      // The first tab is named too: a page may open on another one later, as a competition does after its end.
      const query = { ...router.query, tab: next };
      void router[how]({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
    },
    [router],
  );
  const select = useCallback((next: T) => {
    if (next !== current) go(next, "push");
  }, [current, go]);

  /** The target of a link whose tab is being opened. */
  const target = useRef<string | null>(null);
  const latest = useRef({ allowed, anchors, current, go });
  latest.current = { allowed, anchors, current, go };
  const isReady = router.isReady && loaded;
  useEffect(() => {
    if (!isReady) return;
    const follow = (byUser: boolean) => {
      const id = window.location.hash.slice(1);
      const page = latest.current;
      const tab = Object.hasOwn(page.anchors, id) ? page.anchors[id]! : null;
      if (tab === null || !page.allowed.includes(tab)) return;
      if (tab === page.current) {
        document.getElementById(id)?.scrollIntoView();
        return;
      }
      target.current = id;
      // Replaced, not pushed: going back must not land on the link target and jump forward again.
      page.go(tab, "replace");
      // The link that was followed is hidden with its tab; the focus goes to the tab that opened.
      if (byUser) document.getElementById(tabIds(idBase, tab).tab)?.focus({ preventScroll: true });
    };
    follow(false);
    const onHashChange = () => follow(true);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [idBase, isReady]);

  useEffect(() => {
    if (target.current === null) return;
    document.getElementById(target.current)?.scrollIntoView();
    target.current = null;
  }, [current]);

  return [current, select];
}

/** The page of an address, without the language prefix, the query and the fragment. */
export function pageOfUrl(url: string): string {
  const path = url.split(/[?#]/)[0] ?? "";
  return path.replace(/^\/(?:fa|en)(?=\/|$)/, "").replace(/\/$/, "") || "/";
}

/**
 * Asks before typed text is lost by leaving the page: a reload, a close or an in-app link. Another
 * tab or language of the same page is not leaving it. The way to sign-in never asks: the session is
 * over by then, and nobody may be kept on a page after signing out.
 */
export function useLeaveGuard(prompt: string): void {
  const router = useRouter();
  const here = useRef("");
  here.current = router.asPath;
  const { events } = router;
  useEffect(() => {
    if (!events) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnguardedText()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onRouteStart = (url: string) => {
      if (!hasUnguardedText()) return;
      const next = pageOfUrl(url);
      if (next === pageOfUrl(here.current) || next === "/auth/login") return;
      if (window.confirm(prompt)) return;
      events.emit("routeChangeError");
      // Next.js cancels a navigation only when the handler throws.
      throw "Navigation cancelled: the page has unsaved text";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    events.on("routeChangeStart", onRouteStart);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      events.off("routeChangeStart", onRouteStart);
    };
  }, [events, prompt]);
}
