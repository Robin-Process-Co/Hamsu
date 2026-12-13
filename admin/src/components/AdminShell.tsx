import Link from "next/link";
import { useRouter } from "next/router";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./ui/Button";
import styles from "./AdminShell.module.css";

type NavItem = {
  href: string;
  label: string;
  /** When set, item is shown only if the session includes this catalog permission. */
  permission?: string;
};

/** Only destinations that exist as implemented Admin routes (no unavailable placeholders). */
const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "نمای کلی" },
  { href: "/support/tickets", label: "اختلافات هویت" },
  { href: "/support/non-iranian-identity", label: "هویت غیرایرانی" },
  {
    href: "/communications/providers/smtp",
    label: "پیکربندی SMTP",
    permission: "smtp:manage",
  },
  {
    href: "/communications/registration-email-delivery",
    label: "گزارش تحویل ایمیل ثبت‌نام",
    permission: "registration_email_delivery:view",
  },
  {
    href: "/security/permissions",
    label: "مدیریت مجوزها",
    // No catalog key for "administer grants"; page/API enforce singleton super_admin.
  },
];

function MenuIcon() {
  return (
    <svg className={styles.menuIcon} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path
        d="M3 5h14M3 10h14M3 15h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg className={styles.menuIcon} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path
        d="M5 5l10 10M15 5L5 15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AdminShell(props: {
  title: string;
  support?: string;
  username?: string | null;
  /** Effective catalog permissions for live-nav gating (server remains authoritative). */
  permissions?: string[] | null;
  pageAction?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [navOpen, setNavOpen] = useState(false);
  const [fetchedPermissions, setFetchedPermissions] = useState<string[]>([]);
  const permissions = props.permissions ?? fetchedPermissions;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  const closeNav = useCallback(() => {
    setNavOpen(false);
    window.requestAnimationFrame(() => menuButtonRef.current?.focus());
  }, []);

  useEffect(() => {
    if (props.permissions) return;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) return;
        const me = await res.json();
        if (Array.isArray(me.permissions)) {
          setFetchedPermissions(me.permissions as string[]);
        }
      } catch {
        /* nav stays without gated items */
      }
    })();
  }, [props.permissions]);

  useEffect(() => {
    if (!navOpen) return;
    drawerCloseRef.current?.focus();
    const drawer = document.getElementById("admin-navigation");
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeNav();
        return;
      }
      if (event.key !== "Tab" || !drawer) return;
      const focusable = drawer.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen, closeNav]);

  useEffect(() => {
    const onRoute = () => setNavOpen(false);
    router.events.on("routeChangeComplete", onRoute);
    return () => router.events.off("routeChangeComplete", onRoute);
  }, [router.events]);

  async function onLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    void router.replace("/login");
  }

  function isActive(href: string): boolean {
    if (href === "/") return router.pathname === "/";
    return router.pathname === href || router.pathname.startsWith(`${href}/`);
  }

  return (
    <div
      className={styles.shell}
      dir="rtl"
      lang="fa"
      data-nav-open={navOpen ? "true" : "false"}
    >
      {navOpen ? (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="بستن منوی ناوبری"
          onClick={closeNav}
        />
      ) : null}

      <aside
        className={styles.sidebar}
        aria-label="ناوبری پنل ادمین"
        id="admin-navigation"
      >
        <button
          type="button"
          ref={drawerCloseRef}
          className={styles.drawerClose}
          aria-label="بستن منوی ناوبری"
          onClick={closeNav}
        >
          <CloseIcon />
        </button>
        <div className={styles.brandArea}>
          <img
            className={styles.brandLogo}
            src="/brand/Hamsu-H-Logo-FA-8192.png"
            alt="همسو"
            width={168}
            height={58}
          />
        </div>
        <nav className={styles.nav}>
          {NAV_ITEMS.filter(
            (item) => !item.permission || permissions.includes(item.permission),
          ).map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={[styles.navLink, active ? styles.navLinkActive : ""]
                  .filter(Boolean)
                  .join(" ")}
                aria-current={active ? "page" : undefined}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <p className={styles.planeNote}>صفحهٔ هویت ادمین جدا از پلتفرم اصلی</p>
      </aside>

      <div className={styles.workspace}>
        <header className={styles.header}>
          <div className={styles.headerStart}>
            <button
              type="button"
              ref={menuButtonRef}
              className={styles.menuButton}
              aria-expanded={navOpen}
              aria-controls="admin-navigation"
              onClick={() => setNavOpen((open) => !open)}
            >
              <span className="visually-hidden">
                {navOpen ? "بستن منو" : "باز کردن منو"}
              </span>
              <MenuIcon />
            </button>
            <p className={styles.headerContext} id={titleId}>
              {props.title}
            </p>
          </div>
          <div className={styles.headerEnd}>
            {props.username ? (
              <p className={styles.account}>
                حساب:{" "}
                <span className={[styles.accountName, "ltr-isolate"].join(" ")} dir="ltr">
                  {props.username}
                </span>
              </p>
            ) : null}
            <Button type="button" variant="secondary" onClick={() => void onLogout()}>
              خروج
            </Button>
          </div>
        </header>

        <main className={styles.main} aria-labelledby={titleId}>
          <div className={styles.pageHeading}>
            <div>
              <h1 className={styles.pageTitle}>{props.title}</h1>
              {props.support ? <p className={styles.pageSupport}>{props.support}</p> : null}
            </div>
            {props.pageAction ? <div className={styles.pageAction}>{props.pageAction}</div> : null}
          </div>
          <div className={styles.content}>{props.children}</div>
        </main>
      </div>
    </div>
  );
}
