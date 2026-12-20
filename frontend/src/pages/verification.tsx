import Head from "next/head";
import Link from "next/link";
import type { GetStaticProps } from "next";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import {
  VerificationRequestError,
  completeMobilePossession,
  fetchSessionMe,
  isAuthIntegrationError,
  startMobileOwnershipMatch,
  startMobilePossession,
  submitCompanyVerification,
  submitPassport,
  submitVisualKyc,
  type SessionMeResponse,
} from "@/lib/auth/api";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { TextField } from "@/components/ui/TextField";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { stepProgress } from "@/components/dashboard/dashboardModel";
import { OTP_DIGIT_COUNT } from "@/lib/auth/password";

/** D-118 maximum. The server enforces it; this only avoids a doomed upload. */
const VIDEO_MAX_BYTES = 5 * 1024 * 1024;
const APPLICANT_ACTIONABLE = new Set(["not_started", "in_progress", "correction_required"]);

type CaseView = SessionMeResponse["verificationCases"][number];

function caseOf(me: SessionMeResponse, kind: string): CaseView | null {
  return me.verificationCases.find((c) => c.caseKind === kind) ?? null;
}

/**
 * Post-registration verification journeys (RA9 / §8–§9 / §11).
 * Every status shown comes from identity. The client never approves a step or
 * decides eligibility; participation stays blocked (D-138 inactive).
 */
export default function VerificationPage() {
  const { t } = useTranslation(["verification", "common", "dashboard"]);
  const router = useRouter();
  const [me, setMe] = useState<SessionMeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "warning" | "success"; text: string } | null>(null);

  const [challenge, setChallenge] = useState<{ id: string; resendAt: number } | null>(null);
  const [otp, setOtp] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const [birthDate, setBirthDate] = useState("");
  const [serial, setSerial] = useState("");
  const [video, setVideo] = useState<File | null>(null);
  const [videoError, setVideoError] = useState<string | undefined>(undefined);
  const [fieldError, setFieldError] = useState<{ field: string; text: string } | null>(null);

  const [country, setCountry] = useState("");
  const [passportNumber, setPassportNumber] = useState("");
  const [companyNationalId, setCompanyNationalId] = useState("");
  const [ceoNationalCode, setCeoNationalCode] = useState("");

  const reload = useCallback(async () => {
    try {
      setMe(await fetchSessionMe());
      setLoadError(null);
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
        void router.replace("/auth/login?expired=1");
        return;
      }
      setLoadError(t("common:serviceUnavailable"));
    } finally {
      setLoading(false);
    }
  }, [router, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!challenge) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [challenge]);

  function errorText(err: unknown): string {
    if (err instanceof VerificationRequestError) {
      if (err.status === 401 || err.code === "UNAUTHORIZED") {
        void router.replace("/auth/login?expired=1");
      }
      return t(`verification:error.${err.code}`, { defaultValue: t("verification:error.default") });
    }
    return t("verification:error.default");
  }

  async function run(key: string, action: () => Promise<string | null>) {
    setBusy(key);
    setMessage(null);
    setFieldError(null);
    try {
      const ok = await action();
      if (ok) setMessage({ tone: "success", text: ok });
    } catch (err) {
      const code = err instanceof VerificationRequestError ? err.code : "";
      if (err instanceof VerificationRequestError && err.field) {
        setFieldError({ field: err.field, text: errorText(err) });
      }
      setMessage({
        tone:
          code === "VISUAL_KYC_TEMPORARILY_UNAVAILABLE" ||
          code === "KYB_TEMPORARILY_UNAVAILABLE" ||
          code === "PROVIDER_NOT_ENABLED"
            ? "warning"
            : "error",
        text: errorText(err),
      });
    } finally {
      setBusy(null);
      await reload();
    }
  }

  const onOwnership = () =>
    run("ownership", async () => {
      const result = await startMobileOwnershipMatch();
      return t(`verification:ownership.${result.ownershipMatchStatus}`, {
        defaultValue: t("verification:ownership.indeterminate"),
      });
    });

  const onSendCode = () =>
    run("send", async () => {
      const result = await startMobilePossession();
      if (result.alreadyVerified) return t("verification:possession.verified");
      setChallenge({ id: result.challengeId, resendAt: Date.parse(result.resendAvailableAt) });
      setOtp("");
      return t("verification:possession.sent");
    });

  const onVerifyCode = (event: FormEvent) => {
    event.preventDefault();
    if (!challenge || otp.length !== OTP_DIGIT_COUNT) return;
    void run("verify", async () => {
      await completeMobilePossession(challenge.id, otp);
      setChallenge(null);
      setOtp("");
      return t("verification:possession.verified");
    });
  };

  const onVideo = (file: File | null) => {
    setVideoError(undefined);
    if (file && file.size > VIDEO_MAX_BYTES) {
      setVideo(null);
      setVideoError(t("verification:visual.videoTooLarge"));
      return;
    }
    setVideo(file);
  };

  const onVisual = (event: FormEvent) => {
    event.preventDefault();
    if (!video) {
      setVideoError(t("verification:error.VIDEO_INVALID"));
      return;
    }
    void run("visual", async () => {
      await submitVisualKyc({ video, birthDate: birthDate.trim(), serialNumber: serial.trim() });
      setVideo(null);
      return t("verification:case.underReviewTitle");
    });
  };

  const onPassport = (event: FormEvent) => {
    event.preventDefault();
    void run("passport", async () => {
      await submitPassport({ countryOfIssuance: country.trim(), passportNumber: passportNumber.trim() });
      return t("verification:passport.submitted");
    });
  };

  const onCompany = (event: FormEvent) => {
    event.preventDefault();
    void run("company", async () => {
      const result = await submitCompanyVerification({
        companyNationalId: companyNationalId.trim(),
        ceoNationalCode: ceoNationalCode.trim(),
      });
      if (result.temporarilyUnavailable) {
        throw new VerificationRequestError(503, "KYB_TEMPORARILY_UNAVAILABLE", "KYB temporarily unavailable");
      }
      return t("verification:company.submitted");
    });
  };

  function stateLabel(status: string | null, complete: boolean): string {
    if (complete) return t("verification:state.complete");
    if (!status) return t("verification:state.notStarted");
    return t(`verification:state.${status}`, { defaultValue: status });
  }

  function CaseNotice({ kase }: { kase: CaseView | null }) {
    if (!kase) return null;
    if (kase.status === "under_review") {
      return (
        <Alert tone="info" title={t("verification:case.underReviewTitle")}>
          {t("verification:case.underReviewBody")}
        </Alert>
      );
    }
    if (kase.status === "correction_required") {
      return (
        <Alert tone="warning" title={t("verification:case.correctionTitle")}>
          <p>{t("verification:case.correctionBody")}</p>
          {kase.correctionReason ? (
            <p>
              <strong>{t("verification:case.correctionReason")}:</strong> <bdi>{kase.correctionReason}</bdi>
            </p>
          ) : null}
        </Alert>
      );
    }
    if (kase.status === "rejected") {
      return (
        <Alert tone="error" title={t("verification:case.rejectedTitle")}>
          {t("verification:case.rejectedBody")}
        </Alert>
      );
    }
    if (kase.status === "approved") {
      return (
        <Alert tone="success" title={t("verification:case.approvedTitle")}>
          {t("verification:case.approvedBody")}
        </Alert>
      );
    }
    return null;
  }

  const section: React.CSSProperties = { marginBlockStart: "1.75rem", display: "grid", gap: "0.75rem" };

  function iranian(m: SessionMeResponse) {
    const kase = caseOf(m, "iranian_individual_kyc");
    const open = !kase || APPLICANT_ACTIONABLE.has(kase.status);
    const matched = m.mobile.ownershipMatchStatus === "matched";
    const possessed = m.mobile.accessVerified;
    const resendWait = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
    return (
      <>
        <CaseNotice kase={kase} />

        <section style={section} aria-labelledby="ownership-title">
          <h2 id="ownership-title">{t("verification:ownership.title")}</h2>
          <p>{t("verification:ownership.body")}</p>
          {m.mobile.recorded ? (
            <p>
              {t("verification:ownership.mobile")}: <bdi dir="ltr">{m.mobile.e164Masked}</bdi> ·{" "}
              {stateLabel(m.mobile.ownershipMatchStatus === "not_checked" ? null : m.mobile.ownershipMatchStatus, matched)}
            </p>
          ) : (
            <Alert tone="warning">{t("verification:ownership.noMobile")}</Alert>
          )}
          {!matched && m.mobile.recorded && open ? (
            m.providers.shahkar ? (
              <Button block loading={busy === "ownership"} disabled={Boolean(busy)} onClick={onOwnership}>
                {t("verification:ownership.start")}
              </Button>
            ) : (
              <p>{t("verification:providerNotReady")}</p>
            )
          ) : null}
        </section>

        <section style={section} aria-labelledby="possession-title">
          <h2 id="possession-title">{t("verification:possession.title")}</h2>
          <p>{t("verification:possession.body")}</p>
          {possessed ? (
            <p>{t("verification:possession.verified")}</p>
          ) : !matched ? (
            <p>{t("verification:possession.needsOwnership")}</p>
          ) : !open ? null : !m.providers.smsOtp ? (
            <p>{t("verification:providerNotReady")}</p>
          ) : challenge ? (
            <form onSubmit={onVerifyCode} style={{ display: "grid", gap: "0.75rem" }}>
              <OtpField
                id="sms-code"
                label={t("verification:possession.codeLabel")}
                helpText={t("verification:possession.codeHelp")}
                value={otp}
                onChange={setOtp}
                required
                disabled={Boolean(busy)}
              />
              <Button type="submit" block loading={busy === "verify"} disabled={Boolean(busy) || otp.length !== OTP_DIGIT_COUNT}>
                {t("verification:possession.verify")}
              </Button>
              <Button variant="tertiary" disabled={Boolean(busy) || resendWait > 0} onClick={onSendCode}>
                {resendWait > 0 ? `${t("verification:possession.resend")} (${resendWait.toLocaleString(router.locale)})` : t("verification:possession.resend")}
              </Button>
            </form>
          ) : (
            <Button block loading={busy === "send"} disabled={Boolean(busy)} onClick={onSendCode}>
              {t("verification:possession.send")}
            </Button>
          )}
        </section>

        <section style={section} aria-labelledby="visual-title">
          <h2 id="visual-title">{t("verification:visual.title")}</h2>
          <p>{t("verification:visual.body")}</p>
          {m.visualKyc === "temporarily_unavailable" && open ? (
            <Alert tone="warning">{t("verification:visual.temporarilyUnavailable")}</Alert>
          ) : null}
          {!open ? null : !(matched && possessed) ? (
            <p>{t("verification:visual.needsPossession")}</p>
          ) : !m.providers.visualKyc ? (
            <p>{t("verification:providerNotReady")}</p>
          ) : (
            <form onSubmit={onVisual} style={{ display: "grid", gap: "0.75rem" }}>
              <TextField
                id="birth-date"
                label={t("verification:visual.birthDate")}
                helpText={t("verification:visual.birthDateHelp")}
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                inputMode="numeric"
                pattern="\d{4}/\d{2}/\d{2}"
                placeholder="1371/06/18"
                required
                isolateLtr
                error={fieldError?.field === "birthDate" ? fieldError.text : undefined}
              />
              <TextField
                id="card-serial"
                label={t("verification:visual.serial")}
                helpText={t("verification:visual.serialHelp")}
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                autoComplete="off"
                required
                isolateLtr
                error={fieldError?.field === "serialNumber" ? fieldError.text : undefined}
              />
              <TextField
                id="selfie-video"
                type="file"
                accept="video/*"
                capture="user"
                label={t("verification:visual.video")}
                helpText={t("verification:visual.videoHelp")}
                onChange={(e) => onVideo(e.target.files?.[0] ?? null)}
                required
                error={videoError}
              />
              <p style={{ fontSize: "0.9rem" }}>{t("verification:visual.privacy")}</p>
              <Button type="submit" block loading={busy === "visual"} disabled={Boolean(busy)}>
                {t("verification:visual.submit")}
              </Button>
            </form>
          )}
        </section>
      </>
    );
  }

  function nonIranian(m: SessionMeResponse) {
    const identity = caseOf(m, "non_iranian_identity");
    const mobile = caseOf(m, "non_iranian_mobile");
    const open = !identity || APPLICANT_ACTIONABLE.has(identity.status);
    return (
      <>
        <CaseNotice kase={identity} />
        {mobile ? (
          <p>
            {t("verification:step.support_mobile_review")}: {stateLabel(mobile.status, mobile.status === "approved")}
          </p>
        ) : null}
        {open ? (
          <section style={section} aria-labelledby="passport-title">
            <h2 id="passport-title">{t("verification:passport.title")}</h2>
            <p>{t("verification:passport.body")}</p>
            <form onSubmit={onPassport} style={{ display: "grid", gap: "0.75rem" }}>
              <TextField
                id="passport-country"
                label={t("verification:passport.country")}
                helpText={t("verification:passport.countryHelp")}
                value={country}
                onChange={(e) => setCountry(e.target.value.toUpperCase())}
                maxLength={3}
                autoComplete="off"
                required
                isolateLtr
                error={fieldError?.field === "countryOfIssuance" ? fieldError.text : undefined}
              />
              <TextField
                id="passport-number"
                label={t("verification:passport.number")}
                value={passportNumber}
                onChange={(e) => setPassportNumber(e.target.value)}
                maxLength={20}
                autoComplete="off"
                required
                isolateLtr
                error={fieldError?.field === "passportNumber" ? fieldError.text : undefined}
              />
              <Button type="submit" block loading={busy === "passport"} disabled={Boolean(busy)}>
                {t("verification:passport.submit")}
              </Button>
            </form>
          </section>
        ) : null}
      </>
    );
  }

  function legalEntity(m: SessionMeResponse) {
    const parts = [
      { kind: "company_kyb", label: t("verification:company.kyb") },
      { kind: "ceo_kyc", label: t("verification:company.ceo") },
      { kind: "authority", label: t("verification:company.authority") },
    ].map((p) => ({ ...p, kase: caseOf(m, p.kind) }));
    return (
      <section style={section} aria-labelledby="company-title">
        <h2 id="company-title">{t("verification:company.title")}</h2>
        <p>{t("verification:company.body")}</p>
        <ul>
          {parts.map((p) => (
            <li key={p.kind}>
              {p.label}: {stateLabel(p.kase?.status ?? null, p.kase?.status === "approved")}
            </li>
          ))}
        </ul>
        {parts.map((p) =>
          p.kase?.status === "correction_required" || p.kase?.status === "rejected" ? (
            <CaseNotice key={p.kind} kase={p.kase} />
          ) : null,
        )}
        {!parts.some((p) => !p.kase || APPLICANT_ACTIONABLE.has(p.kase.status)) ? null : !m.providers.corporateKyb ? (
          <Alert tone="info">{t("verification:providerNotReady")}</Alert>
        ) : (
          <form onSubmit={onCompany} style={{ display: "grid", gap: "0.75rem" }}>
            <TextField
              id="company-national-id"
              label={t("verification:company.nationalId")}
              helpText={t("verification:company.nationalIdHelp")}
              value={companyNationalId}
              onChange={(e) => setCompanyNationalId(e.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              maxLength={11}
              autoComplete="off"
              required
              isolateLtr
              error={fieldError?.field === "companyNationalId" ? fieldError.text : undefined}
            />
            <TextField
              id="ceo-national-code"
              label={t("verification:company.ceoNationalCode")}
              helpText={t("verification:company.ceoNationalCodeHelp")}
              value={ceoNationalCode}
              onChange={(e) => setCeoNationalCode(e.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              maxLength={10}
              autoComplete="off"
              required
              isolateLtr
              error={fieldError?.field === "ceoNationalCode" ? fieldError.text : undefined}
            />
            <p style={{ fontSize: "0.9rem" }}>{t("verification:company.privacy")}</p>
            <Button type="submit" block loading={busy === "company"} disabled={Boolean(busy)}>
              {t("verification:company.submit")}
            </Button>
          </form>
        )}
      </section>
    );
  }

  return (
    <>
      <Head>
        <title>{`${t("verification:title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("verification:title")}>
        <main>
          <p style={{ marginBlockEnd: "1.25rem" }}>{t("verification:subtitle")}</p>
          <p>
            <Link href="/dashboard">{t("verification:backDashboard")}</Link>
          </p>

          {loading ? <p role="status">{t("common:loading")}</p> : null}
          {loadError ? (
            <Alert tone="error" title={t("common:integrationGapTitle")}>
              {loadError}
            </Alert>
          ) : null}

          {me ? (
            <>
              <section aria-labelledby="status-title" style={{ marginBlockStart: "1rem" }}>
                <h2 id="status-title">{t("verification:statusTitle")}</h2>
                <p>{t("verification:statusBody")}</p>
                <ul>
                  {me.nextSteps.map((step) => {
                    const progress = stepProgress(me, step);
                    return (
                      <li key={step}>
                        {t(`verification:step.${step}`, { defaultValue: step })}:{" "}
                        <strong>{stateLabel(progress.status, progress.complete)}</strong>
                      </li>
                    );
                  })}
                </ul>
                <p style={{ fontSize: "0.9rem" }}>{t("verification:participationNote")}</p>
              </section>

              {message ? (
                <Alert
                  tone={message.tone}
                  title={message.tone === "success" ? undefined : t("verification:error.title")}
                >
                  {message.text}
                </Alert>
              ) : null}

              {me.accountCategory === "iranian_individual" ? iranian(me) : null}
              {me.accountCategory === "non_iranian_individual" ? nonIranian(me) : null}
              {me.accountCategory === "legal_entity_operator" ? legalEntity(me) : null}
            </>
          ) : null}
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "verification"])),
  },
});
