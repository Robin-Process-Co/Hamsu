import Head from "next/head";
import Link from "next/link";
import type { GetStaticProps } from "next";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import {
  completeSmsAccess,
  fetchSessionMe,
  isAuthIntegrationError,
  startCompanyKyb,
  startMobileOwnershipMatch,
  startSmsAccess,
  submitNonIranianPassport,
  submitVisualKyc,
  type SessionMeResponse,
} from "@/lib/auth/api";
import { clearSession, loadSession } from "@/lib/auth/session";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";

/**
 * Post-registration verification journeys (RA9 / §8–§9 / §11).
 * Visual KYC uses in-browser capture (D-118). Scores route to human review (D-119).
 * Temporary provider unavailability is shown without identity rejection (D-120).
 */
export default function VerificationPage() {
  const { t } = useTranslation(["verification", "common", "dashboard"]);
  const router = useRouter();
  const [me, setMe] = useState<SessionMeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionTone, setActionTone] = useState<"info" | "warning" | "success" | "error">("info");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [smsChallengeId, setSmsChallengeId] = useState<string | null>(null);
  const [smsCode, setSmsCode] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [cardSerial, setCardSerial] = useState("");
  const [passportCountry, setPassportCountry] = useState("");
  const [passportNumber, setPassportNumber] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);

  const refresh = useCallback(async () => {
    const status = await fetchSessionMe();
    setMe(status);
    return status;
  }, []);

  useEffect(() => {
    if (!loadSession()) {
      void router.replace("/auth/login");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const status = await fetchSessionMe();
        if (!cancelled) setMe(status);
      } catch (err) {
        if (cancelled) return;
        clearSession();
        if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
          void router.replace("/auth/login");
          return;
        }
        setError(t("common:serviceUnavailable"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, t]);

  function showErr(err: unknown, fallback: string) {
    setActionTone("warning");
    if (isAuthIntegrationError(err)) {
      if (err.code === "VISUAL_KYC_TEMPORARILY_UNAVAILABLE") {
        setActionTone("info");
        setActionMessage(t("verification:visualUnavailable"));
        return;
      }
      setActionMessage(err.message || fallback);
      return;
    }
    setActionMessage(fallback);
  }

  async function onStartOwnershipMatch() {
    setActionMessage(null);
    setBusy(true);
    try {
      const res = await startMobileOwnershipMatch();
      setActionTone(res.outcome === "matched" ? "success" : "warning");
      setActionMessage(
        t("verification:ownershipResult", {
          outcome: res.outcome,
          mode: res.verificationMode,
        }),
      );
      await refresh();
    } catch (err) {
      showErr(err, t("verification:providerUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function onStartSms() {
    setActionMessage(null);
    setBusy(true);
    try {
      const res = await startSmsAccess();
      setSmsChallengeId(res.challengeId);
      setActionTone("info");
      setActionMessage(
        res.devMockCode
          ? t("verification:smsMockStarted")
          : t("verification:smsStarted"),
      );
      if (res.devMockCode) setSmsCode(res.devMockCode);
      await refresh();
    } catch (err) {
      showErr(err, t("verification:providerUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function onCompleteSms() {
    if (!smsChallengeId) return;
    setBusy(true);
    try {
      await completeSmsAccess({ challengeId: smsChallengeId, code: smsCode });
      setActionTone("success");
      setActionMessage(t("verification:smsComplete"));
      setSmsChallengeId(null);
      await refresh();
    } catch (err) {
      showErr(err, t("verification:providerUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function startCamera() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
    }
    chunksRef.current = [];
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    mediaRef.current = recorder;
  }

  async function onRecordToggle() {
    setActionMessage(null);
    try {
      if (!recording) {
        if (!mediaRef.current) await startCamera();
        mediaRef.current?.start(200);
        setRecording(true);
        return;
      }
      await new Promise<void>((resolve) => {
        const rec = mediaRef.current;
        if (!rec) {
          resolve();
          return;
        }
        rec.onstop = () => resolve();
        rec.stop();
      });
      setRecording(false);
      const stream = videoRef.current?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((tr) => tr.stop());
    } catch {
      setActionTone("error");
      setActionMessage(t("verification:cameraUnavailable"));
    }
  }

  async function onSubmitVisual() {
    setBusy(true);
    setActionMessage(null);
    try {
      const blob = new Blob(chunksRef.current, { type: "video/webm" });
      if (blob.size < 8) {
        setActionTone("warning");
        setActionMessage(t("verification:recordFirst"));
        return;
      }
      if (blob.size > 5 * 1024 * 1024) {
        setActionTone("warning");
        setActionMessage(t("verification:videoTooLarge"));
        return;
      }
      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
      const videoBase64 = btoa(binary);
      const res = await submitVisualKyc({
        birthDate,
        nationalCardSerial: cardSerial,
        videoBase64,
        contentType: "video/webm",
      });
      setActionTone("success");
      setActionMessage(
        t("verification:visualSubmitted", { mode: res.verificationMode }),
      );
      await refresh();
    } catch (err) {
      showErr(err, t("verification:providerUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function onPassport() {
    setBusy(true);
    try {
      await submitNonIranianPassport({
        countryOfIssuance: passportCountry,
        passportNumber,
        objectKey: `synthetic-passport/${Date.now()}`,
      });
      setActionTone("success");
      setActionMessage(t("verification:passportSubmitted"));
      await refresh();
    } catch (err) {
      showErr(err, t("verification:providerUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function onCompanyKyb() {
    setBusy(true);
    try {
      const res = await startCompanyKyb();
      setActionTone("info");
      setActionMessage(
        t("verification:kybEvidenceOnly", { mode: res.verificationMode }),
      );
      await refresh();
    } catch (err) {
      showErr(err, t("verification:providerUnavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>
          {t("verification:title")} · {t("common:appName")}
        </title>
      </Head>
      <main
        style={{
          maxWidth: 720,
          marginInline: "auto",
          paddingBlock: "2.5rem",
          paddingInline: "1.25rem",
        }}
      >
        <h1 style={{ marginBlockEnd: "0.5rem" }}>{t("verification:title")}</h1>
        <p style={{ marginBlockEnd: "1.25rem" }}>{t("verification:subtitle")}</p>
        <p>
          <Link href="/dashboard">{t("verification:backDashboard")}</Link>
        </p>

        {loading ? <p>{t("common:loading")}</p> : null}
        {error ? (
          <Alert tone="error" title={t("common:integrationGapTitle")}>
            {error}
          </Alert>
        ) : null}

        {me ? (
          <>
            <Alert
              tone={me.participationAllowed ? "success" : "warning"}
              title={t("verification:eligibilityTitle")}
            >
              {me.participationAllowed
                ? t("verification:eligibilityAllowed")
                : t("verification:eligibilityBlocked")}
            </Alert>

            <dl style={{ marginBlock: "1.25rem" }}>
              <dt>{t("verification:category")}</dt>
              <dd style={{ marginInlineStart: 0 }}>{me.accountCategory}</dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:mobileRecorded")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                {me.mobile.recorded
                  ? `${me.mobile.e164Masked ?? ""} · ${me.mobile.ownershipMatchStatus}`
                  : t("verification:mobileNotRecorded")}
              </dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:checksTitle")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                {me.checks?.length ? (
                  <ul>
                    {me.checks.map((c) => (
                      <li key={`${c.purpose}-${c.result}`}>
                        {c.purpose}: {c.result}
                      </li>
                    ))}
                  </ul>
                ) : (
                  t("verification:noChecksYet")
                )}
              </dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:nextSteps")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                <ul>
                  {me.nextSteps.map((step) => (
                    <li key={step}>{t(`verification:step.${step}`, { defaultValue: step })}</li>
                  ))}
                </ul>
              </dd>
              <dt style={{ marginBlockStart: "0.75rem" }}>{t("verification:providerMode")}</dt>
              <dd style={{ marginInlineStart: 0 }}>
                {me.providerNotes.finnotechMode || me.providerNotes.finnotechOwnershipMatch} /{" "}
                {me.providerNotes.visualKyc} / {me.providerNotes.outboundSms}
              </dd>
            </dl>

            {me.accountCategory === "iranian_individual" ? (
              <section style={{ display: "grid", gap: "1rem", marginBlockEnd: "1.5rem" }}>
                <h2 style={{ fontSize: "1.1rem" }}>{t("verification:iranianTitle")}</h2>
                <Button
                  type="button"
                  block
                  loading={busy}
                  onClick={onStartOwnershipMatch}
                  disabled={!me.mobile.recorded}
                >
                  {t("verification:startOwnershipMatch")}
                </Button>
                <Button type="button" block loading={busy} onClick={onStartSms}>
                  {t("verification:startSmsAccess")}
                </Button>
                {smsChallengeId ? (
                  <div style={{ display: "grid", gap: "0.5rem" }}>
                    <label>
                      {t("verification:smsCode")}
                      <input
                        value={smsCode}
                        onChange={(e) => setSmsCode(e.target.value)}
                        className="ltr-isolate"
                        autoComplete="one-time-code"
                        style={{ display: "block", width: "100%", marginBlockStart: 4 }}
                      />
                    </label>
                    <Button type="button" loading={busy} onClick={onCompleteSms}>
                      {t("verification:completeSmsAccess")}
                    </Button>
                  </div>
                ) : null}

                <h3 style={{ fontSize: "1rem" }}>{t("verification:visualTitle")}</h3>
                <p style={{ fontSize: "0.9rem" }}>{t("verification:visualNote")}</p>
                <label>
                  {t("verification:birthDate")}
                  <input
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    placeholder="1370-01-01"
                    className="ltr-isolate"
                    style={{ display: "block", width: "100%", marginBlockStart: 4 }}
                  />
                </label>
                <label>
                  {t("verification:cardSerial")}
                  <input
                    value={cardSerial}
                    onChange={(e) => setCardSerial(e.target.value)}
                    className="ltr-isolate"
                    style={{ display: "block", width: "100%", marginBlockStart: 4 }}
                  />
                </label>
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  style={{ width: "100%", maxHeight: 240, background: "#111" }}
                />
                <Button type="button" variant="secondary" onClick={onRecordToggle}>
                  {recording ? t("verification:stopRecord") : t("verification:startRecord")}
                </Button>
                <Button
                  type="button"
                  loading={busy}
                  onClick={onSubmitVisual}
                  disabled={!birthDate || !cardSerial}
                >
                  {t("verification:submitVisual")}
                </Button>
              </section>
            ) : null}

            {me.accountCategory === "non_iranian_individual" ? (
              <section style={{ display: "grid", gap: "0.75rem", marginBlockEnd: "1.5rem" }}>
                <Alert tone="info" title={t("verification:nonIranianTitle")}>
                  {t("verification:nonIranianBody")}
                </Alert>
                <label>
                  {t("verification:passportCountry")}
                  <input
                    value={passportCountry}
                    onChange={(e) => setPassportCountry(e.target.value)}
                    className="ltr-isolate"
                    style={{ display: "block", width: "100%", marginBlockStart: 4 }}
                  />
                </label>
                <label>
                  {t("verification:passportNumber")}
                  <input
                    value={passportNumber}
                    onChange={(e) => setPassportNumber(e.target.value)}
                    className="ltr-isolate"
                    style={{ display: "block", width: "100%", marginBlockStart: 4 }}
                  />
                </label>
                <Button
                  type="button"
                  loading={busy}
                  onClick={onPassport}
                  disabled={!passportCountry || !passportNumber}
                >
                  {t("verification:submitPassport")}
                </Button>
              </section>
            ) : null}

            {me.accountCategory === "legal_entity_operator" ? (
              <section style={{ display: "grid", gap: "0.75rem", marginBlockEnd: "1.5rem" }}>
                <Alert tone="warning" title={t("verification:legalTitle")}>
                  {t("verification:legalBody")}
                </Alert>
                <Button type="button" loading={busy} onClick={onCompanyKyb}>
                  {t("verification:startCompanyKyb")}
                </Button>
              </section>
            ) : null}

            {actionMessage ? (
              <Alert tone={actionTone} title={t("verification:actionTitle")}>
                {actionMessage}
              </Alert>
            ) : null}
          </>
        ) : null}
      </main>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", [
      "common",
      "dashboard",
      "verification",
    ])),
  },
});
