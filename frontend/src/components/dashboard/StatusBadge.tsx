import { IconCheck, IconError, IconInfo, IconSchedule, IconWarning } from "@/components/icons/MaterialIcon";
import type { Tone } from "./dashboardModel";
import styles from "./dashboard.module.css";

const ICON = { success: IconCheck, info: IconSchedule, warning: IconWarning, error: IconError, neutral: IconInfo } as const;

/** Status as text plus a monochrome icon, so meaning never depends on colour alone. */
export function StatusBadge({ tone, label, inverse = false }: { tone: Tone; label: string; inverse?: boolean }) {
  const Icon = ICON[tone];
  return (
    <span className={`${styles.badge} ${styles[`tone_${tone}`]} ${inverse ? styles.badgeInverse : ""}`}>
      <Icon decorative />
      <span>{label}</span>
    </span>
  );
}
