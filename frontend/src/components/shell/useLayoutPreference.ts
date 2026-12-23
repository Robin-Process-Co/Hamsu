import { useCallback, useEffect, useState } from "react";

const KEY = "hamsu.main.layout.v1";

type LayoutPreference = { compactNav: boolean };

/**
 * Non-sensitive layout preference (compact sidebar) in localStorage. Storage that is missing,
 * blocked or full is ignored, so the shell always works with the default layout.
 */
export function useLayoutPreference(persist = true): [LayoutPreference, (next: LayoutPreference) => void] {
  const [pref, setPref] = useState<LayoutPreference>({ compactNav: false });

  useEffect(() => {
    if (!persist) return;
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<LayoutPreference>;
      if (typeof parsed.compactNav === "boolean") setPref({ compactNav: parsed.compactNav });
    } catch {
      // Unavailable storage or a malformed value: keep the default.
    }
  }, [persist]);

  const update = useCallback(
    (next: LayoutPreference) => {
      setPref(next);
      if (!persist) return;
      try {
        window.localStorage.setItem(KEY, JSON.stringify({ compactNav: next.compactNav }));
      } catch {
        // Preference stays for this page only.
      }
    },
    [persist],
  );

  return [pref, update];
}
