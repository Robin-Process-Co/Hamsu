import Link from "next/link";
import styles from "./marketplace.module.css";

/** In-page links between the marketplace views. The shell navigation is not changed. */
export function MarketSectionLinks(props: { current: "opportunities" | "competitions" | "confirmations" | "catalog" }) {
  return (
    <nav aria-label="بخش‌های بازار" className={styles.sectionLinks}>
      <Link href="/marketplace/opportunities" aria-current={props.current === "opportunities" ? "page" : undefined}>
        فرصت‌ها و صف تأیید
      </Link>
      <Link href="/marketplace/competitions" aria-current={props.current === "competitions" ? "page" : undefined}>
        رقابت‌ها
      </Link>
      <Link href="/marketplace/result-confirmations" aria-current={props.current === "confirmations" ? "page" : undefined}>
        تأیید نتیجه
      </Link>
      <Link href="/marketplace/catalog" aria-current={props.current === "catalog" ? "page" : undefined}>
        کاتالوگ محصول
      </Link>
    </nav>
  );
}
