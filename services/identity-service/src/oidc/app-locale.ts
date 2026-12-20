/** Keeps an explicitly selected English journey on the English application routes. */
export function localizedAppPath(app: string, uiLocale: string | undefined, path: string): string {
  const prefix = uiLocale === "en" ? "/en" : "";
  return `${app}${prefix}${path}`;
}
