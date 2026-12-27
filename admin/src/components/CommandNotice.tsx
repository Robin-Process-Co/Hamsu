import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useRef } from "react";
import { clearHold, type Hold } from "../lib/admin-command";
import styles from "./AdminShell.module.css";
import { Button } from "./ui/Button";
import buttonStyles from "./ui/Button.module.css";
import { StatusBanner } from "./ui/StatusBanner";

const TEXT = {
  signed_out:
    "نشست کاربری شما منقضی شده است. اطلاعات واردشده حفظ شده‌اند. لطفاً دوباره وارد شوید و پس از بررسی اطلاعات، درخواست خود را مجدداً ارسال کنید.",
  unknown:
    "نتیجه‌ی درخواست مشخص نیست و ممکن است ثبت شده باشد. اطلاعات واردشده حفظ شده‌اند. پیش از ارسال دوباره، وضعیت تازه را بخوانید.",
  stale: "دوباره وارد شده‌اید. تا وضعیت تازه‌ی این صفحه خوانده نشود، درخواستی ارسال نمی‌شود.",
  review:
    "وضعیت این صفحه تازه شد. درخواست قبلی به‌صورت خودکار تکرار نمی‌شود. وضعیت و اطلاعات واردشده را بررسی کنید و در صورت نیاز، خودتان درخواست را دوباره ثبت کنید.",
} as const;
const STILL_UNKNOWN = "نتیجه‌ی درخواست قبلی همچنان مشخص نیست و ممکن است ثبت شده باشد. ";
const UNKNOWN_ELSEWHERE =
  "نتیجه‌ی درخواستی که از صفحه‌ی دیگری فرستادید مشخص نیست و ممکن است ثبت شده باشد. تا وضعیت همان صفحه بررسی نشود، درخواست تازه‌ای ارسال نمی‌شود.";

/** Explains an active hold (lib/admin-command.ts) and offers the only ways out of it. */
export function CommandNotice(props: { hold: Hold; onRecheck: () => void }) {
  const { phase, busy, failed, asked, unknownAt } = props.hold;
  const { asPath } = useRouter();
  const elsewhere = phase === "unknown" && unknownAt !== null && unknownAt !== asPath.split(/[?#]/)[0];
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (phase !== "none") box.current?.focus();
  }, [phase, asked]);
  if (phase === "none") return null;
  return (
    <div className={styles.commandNotice} ref={box} tabIndex={-1} data-command-hold={phase}>
      <StatusBanner tone={phase === "signed_out" ? "error" : phase === "review" ? "info" : "warning"} role="alert">
        {elsewhere ? UNKNOWN_ELSEWHERE : phase === "review" && unknownAt !== null ? STILL_UNKNOWN + TEXT.review : TEXT[phase]}
      </StatusBanner>
      {failed ? (
        <p className={styles.commandNoticeState} role="status">
          {phase === "signed_out" ? "هنوز وارد نشده‌اید." : "وضعیت تازه خوانده نشد. دوباره تلاش کنید."}
        </p>
      ) : null}
      <div className={styles.commandNoticeActions}>
        {phase === "signed_out" ? (
          // A new tab, because leaving this page would discard the typed text.
          <a className={`${buttonStyles.button} ${buttonStyles.primary}`} href="/login" target="_blank" rel="noopener">
            ورود دوباره در برگه‌ی تازه
          </a>
        ) : null}
        {elsewhere ? (
          <Link className={`${buttonStyles.button} ${buttonStyles.secondary}`} href={unknownAt}>
            رفتن به همان صفحه
          </Link>
        ) : phase === "review" ? (
          <Button
            onClick={(event) => {
              event.currentTarget.closest("main")?.focus();
              clearHold();
            }}
          >
            بررسی کردم
          </Button>
        ) : (
          <Button variant="secondary" disabled={busy} aria-busy={busy} onClick={props.onRecheck}>
            {busy ? "در حال خواندن وضعیت…" : phase === "signed_out" ? "وارد شدم، ادامه" : "خواندن وضعیت تازه"}
          </Button>
        )}
      </div>
    </div>
  );
}
