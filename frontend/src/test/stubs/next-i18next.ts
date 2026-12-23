export function useTranslation(_namespace?: string | string[]) {
  return {
    t: (key: string) => key,
    i18n: { language: "fa", changeLanguage: async (_lang: string) => undefined },
  };
}
