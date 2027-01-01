import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { isLeavingForSession, leaveForSession } from "./admin-command";
import { parseTabParam } from "./admin-tabs";

/**
 * Selected tab kept in a validated `?tab=` query value, so refresh, back and forward keep the
 * view. Only the tab id goes into the URL: never form values or credentials. `name` is for a second
 * choice of the same kind on one page, such as the group of settings shown. It replaces the entry in the
 * history: an arrow key passes every choice on its way, and Back must not walk through them again.
 */
export function usePageTab<T extends string>(allowed: readonly T[], fallback: T, name: "tab" | "group" = "tab"): [T, (next: T) => void] {
  const router = useRouter();
  const current = parseTabParam(router.query[name], allowed, fallback);
  const select = useCallback(
    (next: T) => {
      if (next === current) return;
      const query = { ...router.query };
      if (next === fallback) delete query[name];
      else query[name] = next;
      void router[name === "group" ? "replace" : "push"]({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
    },
    [current, fallback, name, router],
  );
  return [current, select];
}

/**
 * Which tabs of a page hold typed values that were not sent, for their markers. Leaving the page then
 * asks first. Only yes or no is kept here, never a value, so a form with a secret may use it too.
 */
export function useEditedTabs(): [Record<string, boolean>, (tab: string, edited: boolean) => void] {
  const [edited, setEdited] = useState<Record<string, boolean>>({});
  const mark = useCallback((tab: string, on: boolean) => {
    setEdited((current) => (Boolean(current[tab]) === on ? current : { ...current, [tab]: on }));
  }, []);
  useUnsavedChangesGuard(Object.values(edited).some(Boolean));
  return [edited, mark];
}

const DISCARD_PROMPT = "تغییرات ذخیره‌نشده از بین می‌رود. صفحه را ترک می‌کنید؟";

/**
 * Warns before leaving the page (reload, close or in-app navigation) while `dirty` is true.
 * Switching tabs on the same page is not leaving it, so it never prompts. Neither does any way out
 * that the end of the session or another operator forces (`leaveForSession`): nobody may be kept on
 * the page then. A page that opens sign-in by itself does so because its session is over.
 */
export function useUnsavedChangesGuard(dirty: boolean | (() => boolean)): void {
  const router = useRouter();
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const isDirty = () => !isLeavingForSession() && (typeof dirtyRef.current === "function" ? dirtyRef.current() : dirtyRef.current);
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onRouteStart = (url: string) => {
      const nextPath = url.split("?")[0]?.split("#")[0];
      if (nextPath === "/login") leaveForSession(); // the server may answer with a full load
      if (!isDirty()) return;
      const here = router.asPath.split("?")[0]?.split("#")[0];
      if (nextPath === here) return;
      if (window.confirm(DISCARD_PROMPT)) return;
      router.events.emit("routeChangeError");
      // Next.js documents throwing here as the way to cancel a client-side navigation.
      throw "navigation cancelled: unsaved changes";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    router.events.on("routeChangeStart", onRouteStart);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      router.events.off("routeChangeStart", onRouteStart);
    };
  }, [router]);
}
