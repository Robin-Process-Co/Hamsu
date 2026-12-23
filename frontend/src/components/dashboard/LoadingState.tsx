import styles from "./dashboard.module.css";

/** Neutral placeholder lines. Reserves space only; never shows labels before access is known. */
export function LoadingState({ label, lines = 3 }: { label: string; lines?: number }) {
  return (
    <div className={styles.loading} aria-busy="true">
      <p className="visually-hidden" role="status">{label}</p>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className={styles.skeletonLine} style={{ inlineSize: `${92 - i * 14}%` }} />
      ))}
    </div>
  );
}
