/**
 * Keyboard helpers for the mobile Admin drawer.
 * Focus stays inside the open drawer. Escape closes it.
 */

export type DrawerKeyEvent = {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
};

export type Focusable = {
  focus(): void;
};

/** Visible, enabled controls inside the open drawer. Hidden panels and disabled controls are omitted. */
export function isElementDrawerFocusable(element: HTMLElement): boolean {
  if (element.hasAttribute("disabled")) return false;
  if (element.getAttribute("aria-disabled") === "true") return false;
  if (element.tabIndex < 0) return false;
  if (element.closest("[hidden]")) return false;
  let node: HTMLElement | null = element;
  while (node) {
    if (node.hasAttribute("inert") && node !== element.closest("aside")) return false;
    if (node.getAttribute("aria-hidden") === "true") return false;
    node = node.parentElement;
  }
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return true;
}

export function onDrawerKeydown(
  event: DrawerKeyEvent,
  active: Focusable | null,
  items: readonly Focusable[],
): "close" | "trap" | "none" {
  if (event.key === "Escape") {
    event.preventDefault();
    return "close";
  }
  if (event.key !== "Tab" || items.length === 0) return "none";
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
    return "trap";
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
    return "trap";
  }
  return "none";
}
