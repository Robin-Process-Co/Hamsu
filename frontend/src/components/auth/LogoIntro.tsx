import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  LOGO_INTRO_FADE_MS,
  LOGO_INTRO_HOLD_MS,
  LOGO_INTRO_OUT_MS,
  markLogoIntroShown,
  prefersReducedMotion,
  readLogoIntroShown,
} from "@/lib/auth/logoIntro";
import styles from "./LogoIntro.module.css";

type LogoIntroProps = {
  locale: string;
  enabled: boolean;
  onFinished: () => void;
};

/**
 * Full-screen brand logo introduction (design-system.md §9.5).
 * Decorative only — never treated as loading or auth progress.
 */
export function LogoIntro({ locale, enabled, onFinished }: LogoIntroProps) {
  const { t } = useTranslation("auth");
  const [phase, setPhase] = useState<"idle" | "fade" | "hold" | "out" | "done">(
    "idle",
  );
  /** Separates mount (opacity 0) from fade start so CSS animation always runs. */
  const [animateLogo, setAnimateLogo] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (!enabled) {
      onFinished();
      return;
    }

    if (prefersReducedMotion() || readLogoIntroShown()) {
      markLogoIntroShown();
      setPhase("done");
      onFinished();
      return;
    }

    setPhase("fade");
    setAnimateLogo(false);

    // Double rAF: ensure first paint is opacity 0 before starting fade-in.
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setAnimateLogo(true);
      });
    });

    const holdTimer = window.setTimeout(
      () => setPhase("hold"),
      LOGO_INTRO_FADE_MS,
    );
    const outTimer = window.setTimeout(
      () => setPhase("out"),
      LOGO_INTRO_FADE_MS + LOGO_INTRO_HOLD_MS,
    );
    const doneTimer = window.setTimeout(() => {
      markLogoIntroShown();
      setPhase("done");
      onFinished();
    }, LOGO_INTRO_FADE_MS + LOGO_INTRO_HOLD_MS + LOGO_INTRO_OUT_MS);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(holdTimer);
      window.clearTimeout(outTimer);
      window.clearTimeout(doneTimer);
    };
  }, [enabled, onFinished]);

  useEffect(() => {
    if (logoFailed) {
      markLogoIntroShown();
      setPhase("done");
      onFinished();
    }
  }, [logoFailed, onFinished]);

  if (!enabled || phase === "done" || phase === "idle") {
    return null;
  }

  const logoSrc =
    locale === "fa"
      ? "/brand/Hamsu-H-Logo-FA-8192.png"
      : "/brand/Hamsu-H-Logo-EN-8192.png";

  const overlayClass = [
    styles.overlay,
    phase === "out" ? styles.overlayHidden : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={overlayClass} aria-hidden="true">
      {/* Decorative brand transition — not announced as app progress */}
      <img
        className={`${styles.logo} ${animateLogo ? styles.logoVisible : ""}`}
        src={logoSrc}
        alt=""
        width={280}
        height={96}
        decoding="async"
        onError={() => setLogoFailed(true)}
        data-intro-label={t("introAria")}
      />
    </div>
  );
}
