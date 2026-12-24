/** For a write of the panel itself (grants, settings) whose answer did not arrive or proves nothing. */
export const PANEL_OUTCOME_UNKNOWN =
  "نتیجه تأیید نشد و ممکن است تغییر ثبت شده باشد. صفحه را دوباره بارگذاری کنید و پیش از تکرار، وضعیت فعلی را بررسی کنید.";

export const PASSWORD_OUTCOME_UNKNOWN =
  "نتیجه تأیید نشد و ممکن است رمز عبور تغییر کرده باشد. دوباره تلاش کنید؛ اگر رمز فعلی پذیرفته نشد، رمز جدیدی را که همین حالا انتخاب کردید به‌عنوان رمز فعلی وارد کنید و رمز دیگری برگزینید.";

/** The server's own explanation, or for a failure without one: unknown when the server may have acted. */
export function panelWriteError(status: number, message: unknown, refused: string, unknown = PANEL_OUTCOME_UNKNOWN): string {
  if (typeof message === "string" && message) return message;
  return status >= 500 ? unknown : refused;
}
