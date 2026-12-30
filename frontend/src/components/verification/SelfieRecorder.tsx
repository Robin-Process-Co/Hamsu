import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  SELFIE_BITS_PER_SECOND, SELFIE_COUNTDOWN_SECONDS, SELFIE_MAX_BYTES, SELFIE_SECONDS, brightnessOf, recordableKind, selfieAdvice, selfieFile, selfieProblem,
  type SelfieAdvice, type SelfieProblem,
} from "@/lib/media/selfieRecording";
import styles from "./SelfieRecorder.module.css";

type Phase = "idle" | "asking" | "live" | "counting" | "recording";

type SelfieRecorderProps = {
  /** The recording the page holds, or null. */
  file: File | null;
  onRecorded: (file: File | null) => void;
  locale: string;
  /** While the form is sent the camera is closed. */
  disabled: boolean;
  /** A file chosen instead of a recording. A new choice closes the camera; the file stays until a recording takes its place. */
  chosen: File | null;
};

/** The mean brightness of what the camera shows now, or null before its first picture. */
function sample(element: HTMLVideoElement | null, canvas: HTMLCanvasElement): number | null {
  const context = element?.videoWidth ? canvas.getContext("2d", { willReadFrequently: true }) : null;
  if (!element || !context) return null;
  context.drawImage(element, 0, 0, canvas.width, canvas.height);
  return brightnessOf(context.getImageData(0, 0, canvas.width, canvas.height).data);
}

/**
 * Records the selfie video in the page with the front camera, without sound: the check needs the picture only.
 *
 * The recording lives in memory and is sent only with the form. The camera is on from the person's own click until the
 * recording ends, and it goes off when the page is hidden, the step is left or the form is sent. One button keeps its
 * place through all phases, so keyboard focus is never lost.
 */
export function SelfieRecorder({ file, onRecorded, locale, disabled, chosen }: SelfieRecorderProps) {
  const { t } = useTranslation(["verification"]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [left, setLeft] = useState(SELFIE_COUNTDOWN_SECONDS);
  const [problem, setProblem] = useState<SelfieProblem | null>(null);
  const [advice, setAdvice] = useState<SelfieAdvice | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const picture = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const brightness = useRef<number[]>([]);
  /** Changes with every close, so that a late answer to the camera question is recognized. */
  const visit = useRef(0);

  const close = useCallback(() => {
    visit.current += 1;
    const running = recorder.current;
    recorder.current = null;
    if (running) {
      running.ondataavailable = null;
      running.onerror = null;
      running.onstop = null;
      if (running.state !== "inactive") running.stop();
    }
    stream.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    stream.current = null;
  }, []);

  const giveUp = useCallback((why: SelfieProblem) => {
    close();
    setPhase("idle");
    setProblem(why);
  }, [close]);

  useEffect(() => close, [close]);

  useEffect(() => {
    if (!disabled && !chosen) return;
    close();
    setPhase("idle");
  }, [disabled, chosen, close]);

  const on = phase === "live" || phase === "counting" || phase === "recording";

  useEffect(() => {
    if (!on) return;
    const element = picture.current;
    if (element) {
      element.srcObject = stream.current;
      void element.play().catch(() => undefined);
    }
    const onHidden = () => {
      if (document.visibilityState === "hidden") giveUp("interrupted");
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [on, giveUp]);

  const begin = useRef(() => undefined as void);
  begin.current = start;
  useEffect(() => {
    if (phase !== "counting") return;
    const id = window.setInterval(() => {
      const rest = SELFIE_COUNTDOWN_SECONDS - Math.floor((Date.now() - startedAt.current) / 1000);
      if (rest > 0) return setLeft(rest);
      window.clearInterval(id);
      begin.current();
    }, 100);
    return () => window.clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase !== "recording") return;
    const canvas = Object.assign(document.createElement("canvas"), { width: 32, height: 24 });
    const id = window.setInterval(() => {
      const light = sample(picture.current, canvas);
      if (light !== null) brightness.current.push(light);
      const passed = Math.floor((Date.now() - startedAt.current) / 1000);
      setSeconds(Math.min(passed, SELFIE_SECONDS));
      if (passed >= SELFIE_SECONDS && recorder.current?.state === "recording") recorder.current.stop();
    }, 250);
    return () => window.clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (!file) return setUrl(null);
    const address = URL.createObjectURL(file);
    setUrl(address);
    return () => URL.revokeObjectURL(address);
  }, [file]);

  async function openCamera() {
    close();
    const mine = visit.current;
    setProblem(null);
    setAdvice(null);
    if (file) onRecorded(null);
    setPhase("asking");
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      if (mine !== visit.current) return opened.getTracks().forEach((track) => track.stop());
      stream.current = opened;
      opened.getTracks().forEach((track) => {
        track.onended = () => giveUp("interrupted");
      });
      // The page may have been hidden while the browser asked: the camera does not run where nobody sees it.
      if (document.visibilityState === "hidden") return giveUp("interrupted");
      setPhase("live");
    } catch (error) {
      if (mine === visit.current) giveUp(selfieProblem(error));
    }
  }

  function start() {
    const kind = recordableKind();
    if (!stream.current || !kind) return giveUp("failed");
    const parts: Blob[] = [];
    try {
      const next = new MediaRecorder(stream.current, { mimeType: kind, videoBitsPerSecond: SELFIE_BITS_PER_SECOND });
      next.ondataavailable = (event) => {
        if (event.data.size > 0) parts.push(event.data);
      };
      next.onerror = () => giveUp("failed");
      next.onstop = () => {
        const recorded = selfieFile(parts, next.mimeType || kind);
        if (!recorded) return giveUp("failed");
        if (recorded.size > SELFIE_MAX_BYTES) return giveUp("tooLarge");
        setAdvice(selfieAdvice(Date.now() - startedAt.current, brightness.current));
        close();
        setPhase("idle");
        onRecorded(recorded);
      };
      recorder.current = next;
      next.start();
    } catch {
      return giveUp("failed");
    }
    startedAt.current = Date.now();
    brightness.current = [];
    setSeconds(0);
    setPhase("recording");
  }

  function onMain() {
    if (phase === "asking") return;
    if (phase === "live") {
      startedAt.current = Date.now();
      setLeft(SELFIE_COUNTDOWN_SECONDS);
      return setPhase("counting");
    }
    if (phase === "idle") return void openCamera();
    // The second click of a double click on "start" neither ends the countdown nor the recording.
    if (Date.now() - startedAt.current < 1000) return;
    if (phase === "counting") return setPhase("live");
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  const count = (value: number) => value.toLocaleString(locale);
  const step = phase === "idle" && file ? "done" : phase;

  return (
    <div className={styles.recorder} role="group" aria-labelledby="selfie-recorder-title" aria-describedby="selfie-recorder-help">
      <p id="selfie-recorder-title" className={styles.title}>{t("verification:visual.video")}</p>
      <p id="selfie-recorder-help" className={styles.help}>{t("verification:camera.help", { limit: count(SELFIE_SECONDS) })}</p>
      <div className={on || (step === "done" && url) ? styles.stage : undefined}>
        {on ? (
          <div className={styles.frame}>
            <video ref={picture} className={`${styles.picture} ${styles.mirrored}`} muted playsInline aria-label={t("verification:camera.livePicture")} />
            {phase === "counting" ? <span className={styles.countdown} aria-hidden="true">{count(left)}</span> : null}
          </div>
        ) : step === "done" && url ? (
          <video className={styles.picture} src={url} controls muted playsInline aria-label={t("verification:camera.recordedPicture")} />
        ) : null}
        <div className={styles.side}>
          <div className={styles.controls}>
            <Button variant="secondary" onClick={onMain} disabled={disabled} aria-busy={phase === "asking" || undefined}>
              {t(`verification:camera.action.${step}`)}
            </Button>
            {phase === "live" ? (
              <Button variant="tertiary" onClick={() => { close(); setPhase("idle"); }}>{t("verification:camera.close")}</Button>
            ) : null}
            {phase === "counting" ? <span role="timer" className={styles.timer}>{t("verification:camera.startsIn", { left: count(left) })}</span> : null}
            {phase === "recording" ? (
              <span role="timer" className={styles.timer}>{t("verification:camera.time", { passed: count(seconds), limit: count(SELFIE_SECONDS) })}</span>
            ) : null}
          </div>
          <p role="status" className={styles.help}>{step === "idle" ? "" : t(`verification:camera.state.${step}`)}</p>
          {step === "done" && advice ? <Alert tone="warning">{t(`verification:camera.advice.${advice}`)}</Alert> : null}
          {problem ? <Alert tone="error">{t(`verification:camera.problem.${problem}`)}</Alert> : null}
        </div>
      </div>
    </div>
  );
}
