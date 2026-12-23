import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";

/**
 * Active interface locale. Follows the loaded i18next language, which equals the route
 * locale in the Main PWA, so presentation components do not depend on routing alone.
 */
export function useUiLocale(): "fa" | "en" {
  const { i18n } = useTranslation();
  const router = useRouter();
  const lang = i18n?.language ?? router.locale ?? "fa";
  return lang.startsWith("en") ? "en" : "fa";
}
