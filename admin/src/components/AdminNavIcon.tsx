import type { AdminIconId } from "../lib/admin-nav";

type IconProps = {
  name: AdminIconId;
  compact?: boolean;
};

/** Monochrome stroke icons. Size follows the Admin design system (20px, or 16px compact). */
export function AdminNavIcon(props: IconProps) {
  const size = props.compact ? 16 : 20;
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {paths(props.name)}
    </svg>
  );
}

function paths(name: AdminIconId) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (name === "home") {
    return <path {...common} d="M3.5 8.5 10 3.5l6.5 5V16a1 1 0 0 1-1 1h-4.2v-4.2H8.7V17H4.5a1 1 0 0 1-1-1V8.5Z" />;
  }
  if (name === "mail") {
    return (
      <>
        <rect {...common} x="2.5" y="4.5" width="15" height="11" rx="1.5" />
        <path {...common} d="m3.5 6 6.5 5 6.5-5" />
      </>
    );
  }
  if (name === "smtp") {
    return (
      <>
        <rect {...common} x="3" y="3.5" width="14" height="5" rx="1" />
        <rect {...common} x="3" y="11.5" width="14" height="5" rx="1" />
        <path {...common} d="M6 6h.01M6 14h.01" />
      </>
    );
  }
  if (name === "test") {
    return <path {...common} d="M7.5 3h5M8.5 3v5.2L4.4 15.3A1.2 1.2 0 0 0 5.4 17h9.2a1.2 1.2 0 0 0 1-1.7L11.5 8.2V3M6.7 12.5h6.6" />;
  }
  if (name === "evidence") {
    return (
      <>
        <rect {...common} x="4.5" y="2.5" width="11" height="15" rx="1.2" />
        <circle {...common} cx="10" cy="8" r="2.8" />
        <path {...common} d="M7.2 8h5.6M7.5 14h5" />
      </>
    );
  }
  if (name === "settings") {
    return (
      <>
        <path {...common} d="M3 6h7M14 6h3M3 14h3M10 14h7" />
        <circle {...common} cx="12" cy="6" r="2" />
        <circle {...common} cx="8" cy="14" r="2" />
      </>
    );
  }
  if (name === "review") {
    return (
      <>
        <rect {...common} x="4" y="3" width="12" height="14" rx="1.2" />
        <path {...common} d="M7 3.5V2.5h6v1" />
        <path {...common} d="m7 10 2 2 4-4" />
        <path {...common} d="M7 14.5h6" />
      </>
    );
  }
  if (name === "privacy") {
    return (
      <>
        <path {...common} d="M10 2.8 16 5v4.6c0 3.7-2.4 6.3-6 7.6-3.6-1.3-6-3.9-6-7.6V5l6-2.2Z" />
        <circle {...common} cx="10" cy="8.8" r="1.4" />
        <path {...common} d="M10 10.2v2.6" />
      </>
    );
  }
  if (name === "category") {
    return <path {...common} d="M4 6.5h12M13 3.5l3 3-3 3M16 13.5H4M7 10.5l-3 3 3 3" />;
  }
  if (name === "opportunity") {
    return (
      <>
        <path {...common} d="M3.5 4.5v5l7 7a1.4 1.4 0 0 0 2 0l4-4a1.4 1.4 0 0 0 0-2l-7-7h-5a1 1 0 0 0-1 1Z" />
        <path {...common} strokeWidth={2} d="M7 7h.01" />
      </>
    );
  }
  if (name === "competition") {
    return (
      <>
        <circle {...common} cx="10" cy="11.5" r="5.5" />
        <path {...common} d="M10 8.7v2.8l1.9 1.2M8 2.8h4M10 2.8V6M15.2 5.4l1 1" />
      </>
    );
  }
  if (name === "confirmation") {
    return <path {...common} d="m2.2 10.6 3.4 3.4 7-7.6M9.6 13l1 1 7-7.6" />;
  }
  if (name === "scanner") {
    return (
      <>
        <path {...common} d="M3 7V4.5A1.5 1.5 0 0 1 4.5 3H7M13 3h2.5A1.5 1.5 0 0 1 17 4.5V7M17 13v2.5a1.5 1.5 0 0 1-1.5 1.5H13M7 17H4.5A1.5 1.5 0 0 1 3 15.5V13" />
        <path {...common} d="M3 10h14" />
      </>
    );
  }
  if (name === "parties") {
    return (
      <>
        <circle {...common} cx="6" cy="7" r="2.8" />
        <path {...common} d="M1.8 16.5c.4-3 2-4.5 4.2-4.5s3.8 1.5 4.2 4.5" />
        <path {...common} d="M12.5 16.5v-12h5.5v12M14.5 8h1.5M14.5 11.5h1.5" />
      </>
    );
  }
  if (name === "catalog") {
    return (
      <>
        <path {...common} d="M3.5 5.2C5.8 4 8 4 10 5.4c2-1.4 4.2-1.4 6.5-.2v10.3c-2.3-1.2-4.5-1.2-6.5.2-2-1.4-4.2-1.4-6.5-.2V5.2Z" />
        <path {...common} d="M10 5.4v10.3" />
      </>
    );
  }
  if (name === "audit") {
    return (
      <>
        <path {...common} d="M15.5 8.5V6l-3-3H5.7a1.2 1.2 0 0 0-1.2 1.2v11.6A1.2 1.2 0 0 0 5.7 17h2.8" />
        <path {...common} d="M7.5 7h4M7.5 10h2" />
        <circle {...common} cx="13" cy="13" r="2.8" />
        <path {...common} d="m15.1 15.1 2.1 2.1" />
      </>
    );
  }
  if (name === "services") {
    return (
      <>
        <rect {...common} x="3" y="3.5" width="6" height="6" rx="1" />
        <rect {...common} x="11" y="3.5" width="6" height="6" rx="1" />
        <rect {...common} x="3" y="11.5" width="6" height="6" rx="1" />
        <rect {...common} x="11" y="11.5" width="6" height="6" rx="1" />
      </>
    );
  }
  return (
    <>
      <circle {...common} cx="6.5" cy="13.5" r="3.5" />
      <path {...common} d="M9 11 16.5 3.5M13.5 6.5l2.5 2.5M11.5 8.5l1.8 1.8" />
    </>
  );
}

/** Points back: to the right in Persian. */
export function BackChevron() {
  return (
    <svg viewBox="0 0 20 20" width={16} height={16} aria-hidden="true" focusable="false">
      <path
        d="m8 5 5 5-5 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
