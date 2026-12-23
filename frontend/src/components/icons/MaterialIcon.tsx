import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & {
  title?: string;
  decorative?: boolean;
};

function BaseIcon({
  title,
  decorative = true,
  children,
  ...props
}: IconProps & { children: ReactNode }) {
  const ariaHidden = decorative && !title ? true : undefined;
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
      role={title ? "img" : undefined}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

/** Material Symbols–style outlined monochrome icons (SVG exports). */
export function IconHome(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1Z" />
    </BaseIcon>
  );
}

export function IconVisibility(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </BaseIcon>
  );
}

export function IconVisibilityOff(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5" />
      <path d="M9.9 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a17.5 17.5 0 0 1-3.2 4.2" />
      <path d="M6.1 6.1C4 7.8 2.5 10 2 12s3.5 7 10 7c1.5 0 2.9-.3 4.1-.8" />
    </BaseIcon>
  );
}

export function IconError(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5" />
      <path d="M12 16h.01" />
    </BaseIcon>
  );
}

export function IconInfo(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </BaseIcon>
  );
}

export function IconWarning(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 10v5" />
      <path d="M12 17h.01" />
    </BaseIcon>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.5 2.5L16 9" />
    </BaseIcon>
  );
}

export function IconMenu(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </BaseIcon>
  );
}

export function IconClose(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </BaseIcon>
  );
}

export function IconDashboard(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="4.5" rx="1.5" />
      <rect x="13.5" y="11" width="7" height="9.5" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    </BaseIcon>
  );
}

export function IconVerified(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 3 14.2 5l2.8-.4.8 2.7 2.4 1.6-1.2 2.6.4 2.8-2.7.8L14.2 19 12 21l-2.2-2-2.8.4-.8-2.7L3.8 15l1.2-2.6-.4-2.8 2.7-.8L9.8 5 12 3Z" />
      <path d="m8.8 12.2 2.1 2.1 4.3-4.4" />
    </BaseIcon>
  );
}

export function IconSupport(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5a2.5 2.5 0 0 1 4.7 1c0 1.6-2.2 1.8-2.2 3.2" />
      <path d="M12 17h.01" />
    </BaseIcon>
  );
}

export function IconAccount(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="8.5" r="3" />
      <path d="M5.5 19.5c1.2-3 3.4-4.5 6.5-4.5s5.3 1.5 6.5 4.5" />
    </BaseIcon>
  );
}

export function IconSchedule(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </BaseIcon>
  );
}

export function IconLock(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </BaseIcon>
  );
}

/** Points toward inline end; mirror with `[dir="rtl"]` styling where direction matters. */
export function IconArrowForward(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </BaseIcon>
  );
}

export function IconRefresh(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </BaseIcon>
  );
}

export function IconPhone(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="7" y="2.5" width="10" height="19" rx="2" />
      <path d="M11 18h2" />
    </BaseIcon>
  );
}

export function IconCamera(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z" />
      <circle cx="12" cy="13" r="3.25" />
    </BaseIcon>
  );
}

export function IconBusiness(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 20.5V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5v15" />
      <path d="M14 10h4.5a1.5 1.5 0 0 1 1.5 1.5v9" />
      <path d="M2.5 20.5h19M7.5 8h3M7.5 12h3M7.5 16h3" />
    </BaseIcon>
  );
}

export function IconMail(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="m3.5 7 8.5 6 8.5-6" />
    </BaseIcon>
  );
}

export function IconDocument(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </BaseIcon>
  );
}

export function IconStorefront(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 9.5 5.5 4h13L20 9.5M4 9.5h16M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
      <path d="M5.5 12.5V20h13v-7.5M10 20v-4.5h4V20" />
    </BaseIcon>
  );
}

export function IconListAlt(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3.5" y="4" width="17" height="16" rx="2" />
      <path d="M8 9h8M8 12.5h8M8 16h5" />
    </BaseIcon>
  );
}

export function IconSend(props: IconProps) {
  return (
    <BaseIcon {...props} className={`${props.className ?? ""} hamsu-directional`.trim()}>
      <path d="M4 12 20 4l-4.5 16-3.5-6.5L4 12Z" />
      <path d="m12 13.5 3.5-5" />
    </BaseIcon>
  );
}

export function IconHandshake(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.5 11.5 6 8l3 1.5 3-2 4 .5 5.5 3.5" />
      <path d="m6 8-3.5 3.5L7 16l1.5-1M21.5 11.5 17 16l-4.5 3.5-2-1.5-2-1.5L7 16" />
      <path d="m12 7.5-3 3.2a1.3 1.3 0 0 0 1.9 1.8L13 10.5l4 4" />
    </BaseIcon>
  );
}

export function IconWallet(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v2.5" />
      <rect x="4" y="7.5" width="16" height="12" rx="2" />
      <path d="M16 13.5h.01" />
    </BaseIcon>
  );
}

export function IconNotifications(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15L6 16.5Z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </BaseIcon>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </BaseIcon>
  );
}

export function IconExpandMore(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </BaseIcon>
  );
}

/** Points toward inline-end in LTR; the `hamsu-directional` class mirrors it in RTL. */
export function IconChevronForward(props: IconProps) {
  return (
    <BaseIcon {...props} className={`${props.className ?? ""} hamsu-directional`.trim()}>
      <path d="m9.5 6 6 6-6 6" />
    </BaseIcon>
  );
}

export function IconSidebar(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15" />
    </BaseIcon>
  );
}

export function IconLogout(props: IconProps) {
  return (
    <BaseIcon {...props} className={`${props.className ?? ""} hamsu-directional`.trim()}>
      <path d="M10 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h4M15 8l4 4-4 4M19 12H9.5" />
    </BaseIcon>
  );
}

export function IconCalendar(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </BaseIcon>
  );
}

export function IconTask(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="m8 12 2.5 2.5L16 9" />
    </BaseIcon>
  );
}

export function IconShield(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 3.5 19 6v5.5c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6l7-2.5Z" />
      <path d="m9 12 2 2 4-4" />
    </BaseIcon>
  );
}

export function IconPerson(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.6 3.5-5.5 7-5.5s6.2 1.9 7 5.5" />
    </BaseIcon>
  );
}
