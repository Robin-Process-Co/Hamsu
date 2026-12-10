import {
  IconCheck,
  IconError,
  IconInfo,
  IconWarning,
} from "@/components/icons/MaterialIcon";
import styles from "./Alert.module.css";

export type AlertTone = "error" | "warning" | "info" | "success";

type AlertProps = {
  tone: AlertTone;
  title?: string;
  children: React.ReactNode;
  role?: "alert" | "status";
};

const ICONS = {
  error: IconError,
  warning: IconWarning,
  info: IconInfo,
  success: IconCheck,
} as const;

export function Alert({
  tone,
  title,
  children,
  role = tone === "error" ? "alert" : "status",
}: AlertProps) {
  const Icon = ICONS[tone];
  return (
    <div className={`${styles.root} ${styles[tone]}`} role={role}>
      <span className={styles.icon} aria-hidden="true">
        <Icon />
      </span>
      <div className={styles.body}>
        {title ? <p className={styles.title}>{title}</p> : null}
        <div className={styles.message}>{children}</div>
      </div>
    </div>
  );
}
