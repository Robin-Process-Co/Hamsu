import { useRouter } from "next/router";
import { useCallback, useEffect, useRef } from "react";
import { parseTabParam } from "./admin-tabs";

/**
 * Selected tab kept in a validated `?tab=` query value, so refresh, back and forward keep the
 * view. Only the tab id goes into the URL: never form values or credentials. `name` is for a second
 * choice of the same kind on one page, such as the group of settings shown.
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
      void router.push({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
    },
    [current, fallback, name, router],
  );
  return [current, select];
}

const DISCARD_PROMPT = "تغییرات ذخیره‌نشده از بین می‌رود. صفحه را ترک می‌کنید؟";

/**
 * Warns before leaving the page (reload, close or in-app navigation) while `dirty` is true.
 * Switching tabs on the same page is not leaving it, so it never prompts. Neither does the way to
 * sign-in: the session is over by then, and nobody may be kept on the page after signing out.
 */
export function useUnsavedChangesGuard(dirty: boolean | (() => boolean)): void {
  const router = useRouter();
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const isDirty = () => (typeof dirtyRef.current === "function" ? dirtyRef.current() : dirtyRef.current);
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onRouteStart = (url: string) => {
      if (!isDirty()) return;
      const nextPath = url.split("?")[0]?.split("#")[0];
      const here = router.asPath.split("?")[0]?.split("#")[0];
      if (nextPath === here || nextPath === "/login") return;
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
