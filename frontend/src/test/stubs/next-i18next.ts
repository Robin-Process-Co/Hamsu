export function useTranslation(_namespace?: string | string[]) {
  return {
    t: (key: string) => key,
  };
}
