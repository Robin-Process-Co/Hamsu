/**
 * Presentation preferences for the Admin sidebar.
 * Values are layout only. Do not store permissions, session, or account data here.
 */

export const SIDEBAR_COLLAPSED_KEY = "hamsu.admin.sidebar.collapsed";
export const SIDEBAR_OPEN_GROUPS_KEY = "hamsu.admin.sidebar.openGroups";
export const SIDEBAR_SCROLL_KEY = "hamsu.admin.sidebar.scroll";

type KeyValueStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function readCollapsedPreference(storage: KeyValueStore): boolean {
  try {
    return storage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCollapsedPreference(storage: KeyValueStore, collapsed: boolean): void {
  try {
    storage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Blocked storage must not break the shell.
  }
}

export function readOpenGroups(
  storage: KeyValueStore,
  allowedIds: readonly string[],
): string[] {
  try {
    const raw = storage.getItem(SIDEBAR_OPEN_GROUPS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(allowedIds);
    return parsed.filter((id): id is string => typeof id === "string" && allowed.has(id));
  } catch {
    return [];
  }
}

export function writeOpenGroups(storage: KeyValueStore, groupIds: readonly string[]): void {
  try {
    storage.setItem(SIDEBAR_OPEN_GROUPS_KEY, JSON.stringify([...groupIds]));
  } catch {
    // Blocked storage must not break the shell.
  }
}

export function readSidebarScroll(storage: KeyValueStore): number | null {
  try {
    const raw = storage.getItem(SIDEBAR_SCROLL_KEY);
    if (raw == null || raw === "") return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.min(value, 100000);
  } catch {
    return null;
  }
}

export function writeSidebarScroll(storage: KeyValueStore, scrollTop: number): void {
  try {
    if (!Number.isFinite(scrollTop) || scrollTop < 0) return;
    storage.setItem(SIDEBAR_SCROLL_KEY, String(Math.min(Math.round(scrollTop), 100000)));
  } catch {
    // Blocked storage must not break the shell.
  }
}
