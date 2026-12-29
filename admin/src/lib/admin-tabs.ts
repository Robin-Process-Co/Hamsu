/**
 * Pure tab behaviour shared by the Admin `Tabs` component (admin-design-system.md §2.1).
 * Kept free of React so the keyboard model and URL-state parsing are unit-tested directly.
 */

/**
 * Index of the tab a key moves to, or null when the key is not a tab-navigation key.
 * Arrows follow the visual order: in RTL, ArrowLeft moves to the next tab. Both ends wrap, and a
 * disabled tab is passed over.
 */
export function nextTabIndex(
  key: string, current: number, count: number, rtl: boolean, enabled: (index: number) => boolean = () => true,
): number | null {
  /** The first enabled tab from `start` on, in steps of `step`, or null when no tab is enabled. */
  const from = (start: number, step: 1 | -1): number | null => {
    for (let i = 0; i < count; i += 1) {
      const index = (start + i * step + count * 2) % count;
      if (enabled(index)) return index;
    }
    return null;
  };
  switch (key) {
    case "Home":
      return from(0, 1);
    case "End":
      return from(count - 1, -1);
    case "ArrowRight":
      return rtl ? from(current - 1, -1) : from(current + 1, 1);
    case "ArrowLeft":
      return rtl ? from(current + 1, 1) : from(current - 1, -1);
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
