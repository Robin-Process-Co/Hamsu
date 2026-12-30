import { useUiLocale } from "@/lib/i18n/useUiLocale";
import { useTranslation } from "next-i18next/pages";
import {
  IconBusiness,
  IconCamera,
  IconCheck,
  IconDocument,
  IconError,
  IconInfo,
  IconLock,
  IconMail,
  IconPhone,
  IconSchedule,
  IconVerified,
  IconWarning,
} from "@/components/icons/MaterialIcon";
import { formatCount, stepTone, type JourneyStep, type StepId, type StepState } from "./journeyModel";
import styles from "./journey.module.css";

type IconComponent = typeof IconCheck;

/** Icon and number of localized preparation items for each step. Text lives in locale files. */
export const STEP_META: Record<StepId, { icon: IconComponent; prepCount: number }> = {
  registration: { icon: IconMail, prepCount: 0 },
  ownership: { icon: IconPhone, prepCount: 2 },
  possession: { icon: IconPhone, prepCount: 2 },
  visual: { icon: IconCamera, prepCount: 4 },
  review: { icon: IconVerified, prepCount: 0 },
  passport: { icon: IconDocument, prepCount: 2 },
  identity_review: { icon: IconVerified, prepCount: 0 },
  mobile_review: { icon: IconPhone, prepCount: 0 },
  company: { icon: IconBusiness, prepCount: 3 },
  ceo: { icon: IconBusiness, prepCount: 3 },
  authority: { icon: IconBusiness, prepCount: 3 },
  foreign_company: { icon: IconBusiness, prepCount: 2 },
  foreign_ceo: { icon: IconDocument, prepCount: 2 },
  foreign_authority: { icon: IconVerified, prepCount: 1 },
};

const TONE_CLASS = {
  success: styles.toneSuccess,
  info: styles.toneInfo,
  warning: styles.toneWarning,
  error: styles.toneError,
  neutral: styles.toneNeutral,
  current: styles.toneCurrent,
} as const;

function StateIcon({ state }: { state: StepState }) {
  switch (stepTone(state)) {
    case "success":
      return <IconCheck decorative />;
    case "info":
      return <IconSchedule decorative />;
    case "warning":
      return <IconWarning decorative />;
    case "error":
      return <IconError decorative />;
    case "current":
      return <IconInfo decorative />;
    default:
      return <IconLock decorative />;
  }
}

/** Text plus icon, so status never depends on colour alone. */
export function StateBadge({ state, fileNeeded = false }: { state: StepState; fileNeeded?: boolean }) {
  const { t } = useTranslation(["verification"]);
  return (
    <span className={`${styles.badge} ${TONE_CLASS[stepTone(state)]}`}>
      <StateIcon state={state} />
      <span>{t(`verification:journey.state.${fileNeeded ? "file_needed" : state}`)}</span>
    </span>
  );
}

/** Factual step count shown as segments. Not a percentage and not an approval measure. */
export function JourneyProgress({ steps, inverse = false }: { steps: JourneyStep[]; inverse?: boolean }) {
  const { t } = useTranslation(["verification"]);
  const locale = useUiLocale();
  const done = steps.filter((s) => s.state === "complete" || s.state === "approved").length;
  const label = t("verification:journey.progress", {
    done: formatCount(done, locale),
    total: formatCount(steps.length, locale),
  });
  return (
    <div className={`${styles.progress} ${inverse ? styles.progressInverse : ""}`}>
      <ol className={styles.segments} aria-hidden="true">
        {steps.map((s) => (
          <li key={s.id} className={`${styles.segment} ${TONE_CLASS[stepTone(s.state)]}`} />
        ))}
      </ol>
      <p className={styles.progressLabel}>{label}</p>
    </div>
  );
}

type StepperProps = {
  steps: JourneyStep[];
  currentId: StepId | null;
  /** When given, each step is a button that selects it; otherwise the list is read-only. */
  selectedId?: StepId | null;
  onSelect?: (id: StepId) => void;
  /** Show the preparation list under the current step (dashboard overview). */
  showPreparation?: boolean;
  labelledBy?: string;
};

/**
 * Ordered verification steps for one account category. Shared by the dashboard overview
 * and the `/verification` step rail so both describe the same server facts.
 */
export function JourneyStepper({ steps, currentId, selectedId, onSelect, showPreparation = false, labelledBy }: StepperProps) {
  const { t } = useTranslation(["verification"]);
  const locale = useUiLocale();
  return (
    <ol className={styles.stepper} aria-labelledby={labelledBy}>
      {steps.map((s, index) => {
        const Icon = STEP_META[s.id].icon;
        const isCurrent = s.id === currentId;
        const isSelected = selectedId === s.id;
        const content = (
          <>
            <span className={`${styles.marker} ${TONE_CLASS[stepTone(s.state)]}`} aria-hidden="true">
              {s.state === "complete" || s.state === "approved" ? <IconCheck decorative /> : <Icon decorative />}
            </span>
            <span className={styles.stepBody}>
              <span className={styles.stepIndex}>{t("verification:journey.stepNumber", { n: formatCount(index + 1, locale) })}</span>
              <span className={styles.stepTitle}>{t(`verification:journey.step.${s.id}.title`)}</span>
              <StateBadge state={s.state} fileNeeded={s.fileNeeded} />
            </span>
          </>
        );
        return (
          <li
            key={s.id}
            className={`${styles.stepItem} ${isCurrent ? styles.stepCurrent : ""} ${isSelected ? styles.stepSelected : ""}`}
            aria-current={isCurrent ? "step" : undefined}
          >
            {onSelect ? (
              <button type="button" className={styles.stepButton} aria-pressed={isSelected} onClick={() => onSelect(s.id)}>
                {content}
              </button>
            ) : (
              <div className={styles.stepRow}>{content}</div>
            )}
            {showPreparation && isCurrent && s.actionable && !s.fileNeeded ? <Preparation id={s.id} compact /> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** "Before you start" list for an actionable step. */
export function Preparation({ id, compact = false }: { id: StepId; compact?: boolean }) {
  const { t } = useTranslation(["verification"]);
  const count = STEP_META[id].prepCount;
  if (count === 0) return null;
  return (
    <div className={`${styles.prep} ${compact ? styles.prepCompact : ""}`}>
      <p className={styles.prepTitle}>{t("verification:journey.prepareTitle")}</p>
      <ul className={styles.prepList}>
        {Array.from({ length: count }, (_, i) => (
          <li key={i}>
            <IconCheck decorative />
            <span>{t(`verification:journey.step.${id}.prep${i + 1}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
