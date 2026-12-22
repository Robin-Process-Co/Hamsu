import Link from "next/link";
import styles from "./marketplace.module.css";

/** In-page links between the two supervision views. The shell navigation is not changed. */
export function MarketSectionLinks(props: { current: "opportunities" | "competitions" }) {
  return (
    <nav aria-label="بخش‌های بازار" className={styles.sectionLinks}>
      <Link href="/marketplace/opportunities" aria-current={props.current === "opportunities" ? "page" : undefined}>
        فرصت‌ها و صف تأیید
      </Link>
      <Link href="/marketplace/competitions" aria-current={props.current === "competitions" ? "page" : undefined}>
        رقابت‌ها و تخصیص
      </Link>
    </nav>
  );
}
