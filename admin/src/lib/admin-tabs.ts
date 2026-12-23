/**
 * Pure tab behaviour shared by the Admin `Tabs` component (admin-design-system.md §2.1).
 * Kept free of React so the keyboard model and URL-state parsing are unit-tested directly.
 */

/**
 * Index of the tab a key moves to, or null when the key is not a tab-navigation key.
 * Arrows follow the visual order: in RTL, ArrowLeft moves to the next tab. Both ends wrap.
 */
export function nextTabIndex(key: string, current: number, count: number, rtl: boolean): number | null {
  if (count <= 0) return null;
  const forward = (current + 1) % count;
  const back = (current - 1 + count) % count;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowRight":
      return rtl ? back : forward;
    case "ArrowLeft":
      return rtl ? forward : back;
    default:
      return null;
  }
}

/**
 * Validates a `?tab=` query value against the page's own tab ids. Anything else, including
 * arrays and unknown ids, falls back, so the URL can never select a tab the page does not render.
 */
export function parseTabParam<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Stable element ids that tie a tab to its panel (aria-controls / aria-labelledby). */
export function tabIds(base: string, id: string): { tab: string; panel: string } {
  return { tab: `${base}-tab-${id}`, panel: `${base}-panel-${id}` };
}
