import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import {
  completeRegistrationPassword,
  isAuthIntegrationError,
  readRegistrationContinuation,
  readTestTexts,
  resendAuthOtp,
  startRegistration,
  type AccountCategory,
  type IndividualOrigin,
  type RegistrationDraft,
  verifyRegistrationEmailOtp,
} from "@/lib/auth/api";
import { formatRemaining } from "@/lib/auth/otpInput";
import { OTP_RESEND_INTERVAL_SECONDS } from "@/lib/auth/password";
import {
  emailSchema,
  iranianRegistrationDetailsSchema,
  otpSchema,
  passwordSchema,
  zodToFieldErrors,
} from "@/lib/validation/authSchemas";
import { normalizeIranianMobile, toLatinDigits } from "@/lib/validation/iran";
import { browserIsSecurePasswordContext, SecurePasswordGate } from "@/components/auth/SecurePasswordGate";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { TestTexts } from "@/components/legal/TestTexts";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { PasswordField } from "@/components/ui/PasswordField";
import { CheckboxField, SelectField, TextField } from "@/components/ui/TextField";
import { DateField } from "@/components/ui/DateField";
import { dateFieldLabels } from "@/components/ui/dateFieldLabels";
import { todayIso } from "@/lib/date/calendar";
import { formatInteger } from "@/lib/market/decimal";
import { COMPANY_TYPES, countryOptions, type CompanyType } from "@/lib/countries";
import { acceptedVersions, NO_LEGAL_DOCUMENTS, publishedDocuments, type LegalDocuments } from "@/lib/legal/documents";
import { useLegalDocuments } from "@/lib/legal/useLegalDocuments";
import { companyVerificationNoteKey, legalEntityFieldErrors } from "@/lib/validation/legalEntity";
import fieldStyles from "@/components/ui/Field.module.css";
import legalStyles from "@/components/legal/legal.module.css";

type Step =
  | "category"
  | "origin"
  | "details"
  | "emailOtp"
  | "password"
  | "continuationRequired"
  | "unavailable"
  | "accountReady"
  | "complete";

/**
 * The company form in three short steps (D-292): the company, its CEO, the contact. Nothing is sent
 * before the last one; it is still one request.
 */
const COMPANY_PARTS = [
  { title: "auth:companySection", fields: ["legalName", "countryOfIncorporation", "companyType", "companyTypeOther", "registrationNumber", "registrationDate"] },
  { title: "auth:ceoSection", fields: ["ceoFirstName", "ceoLastName", "ceoNationality"] },
  { title: "auth:contactSection", fields: ["email", "terms"] },
];

export function RegisterWizard() {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const [step, setStep] = useState<Step>("category");
  const [category, setCategory] = useState<AccountCategory | null>(null);
  const [part, setPart] = useState(0);
  const [origin, setOrigin] = useState<IndividualOrigin | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [nationality, setNationality] = useState("");
  const [legalName, setLegalName] = useState("");
  const [countryOfIncorporation, setCountryOfIncorporation] = useState("");
  const [companyType, setCompanyType] = useState<CompanyType | "">("");
  const [companyTypeOther, setCompanyTypeOther] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [registrationDate, setRegistrationDate] = useState("");
  const [ceoFirstName, setCeoFirstName] = useState("");
  const [ceoLastName, setCeoLastName] = useState("");
  const [ceoNationality, setCeoNationality] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const { documents: published, state: legalState, testRegistrationOnly, reload: reloadLegal } = useLegalDocuments();
  /** Where only test mailboxes register, the address comes first and the server answers with the test texts for it (D-362). */
  const [testTexts, setTestTexts] = useState<LegalDocuments | null>(null);
  const [testTextsMissing, setTestTextsMissing] = useState(false);
  const textsRound = useRef(0);
  const documents = testRegistrationOnly ? testTexts ?? NO_LEGAL_DOCUMENTS : published;
  /** What was linked beside the box when it was ticked. A text that appears later was not accepted. */
  const [shownVersions, setShownVersions] = useState<ReturnType<typeof acceptedVersions> & { legalLanguage?: "fa" | "en"; testTexts?: true }>({});
  /** The texts changed after the first step: the person begins again, and the continuation must not lead back to the password. */
  const restarted = useRef(false);
  const [legalNotice, setLegalNotice] = useState(false);
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [registrationRequestId, setRegistrationRequestId] = useState<
    string | null
  >(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateConflict, setDuplicateConflict] = useState(false);
  const [duplicateField, setDuplicateField] = useState<string | null>(null);
  const [emailDeliveryFailed, setEmailDeliveryFailed] = useState(false);
  const [recoveryPaths, setRecoveryPaths] = useState<{
    passwordRecoveryPath: string;
    usernameRecoveryPath: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [resolvingContinuation, setResolvingContinuation] = useState(true);

  const requiredLabel = t("common:required");
  const clockLocale = router.locale === "en" ? "en" : "fa";
  const companyNoteKey = companyVerificationNoteKey(countryOfIncorporation);
  const allCountryOptions = useMemo(() => countryOptions(clockLocale), [clockLocale]);
  const foreignNationalityOptions = useMemo(() => countryOptions(clockLocale, ["IR"]), [clockLocale]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(
      () => setResendSeconds((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  useEffect(() => {
    if (!router.isReady || step !== "category" || restarted.current) return;
    const raw = router.query.request;
    const requestId = typeof raw === "string" ? raw.trim() : "";
    let cancelled = false;
    setResolvingContinuation(true);
    readRegistrationContinuation(requestId || undefined)
      .then((result) => {
        if (cancelled) return;
        if (result.registrationRequestId) {
          setRegistrationRequestId(result.registrationRequestId);
        }
        if (result.step === "password" && window.isSecureContext) {
          setStep("password");
        } else if (result.step === "password" || result.step === "continuation_required") {
          setStep("continuationRequired");
        } else if (result.step === "email_otp") {
          setStep("emailOtp");
        } else if (result.step === "account_ready") {
          setStep("accountReady");
        } else if (result.step === "unavailable") {
          setStep("unavailable");
        } else {
          setStep("category");
        }
      })
      .catch(() => {
        if (!cancelled) setStep(requestId ? "unavailable" : "category");
      })
      .finally(() => {
        if (!cancelled) setResolvingContinuation(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router.isReady, router.query.request, step]);

  // A refused step takes the reader to the first field that needs attention.
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (Object.keys(fieldErrors).length > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fieldErrors]);

  // Another part of the company form starts at its title, unless a field there needs attention.
  const partTitle = useRef<HTMLParagraphElement>(null);
  const shownPart = useRef(0);
  useEffect(() => {
    if (shownPart.current === part) return;
    shownPart.current = part;
    if (!form.current?.querySelector('[aria-invalid="true"]')) partTitle.current?.focus();
  }, [part]);

  // The address form and the fixed address take turns; the focus follows.
  const addressLine = useRef<HTMLParagraphElement>(null);
  const hadTestTexts = useRef(false);
  useEffect(() => {
    if (hadTestTexts.current === Boolean(testTexts)) return;
    hadTestTexts.current = Boolean(testTexts);
    (testTexts ? addressLine.current : document.getElementById("reg-email"))?.focus();
  }, [testTexts]);

  /** Only the selected category's fields are sent; abandoned category input stays local. */
  const draft: RegistrationDraft | null = useMemo(() => {
    if (!category || !email) return null;
    const common = { category, email: email.trim(), termsAccepted, ...shownVersions };
    if (category === "legal_entity") {
      return {
        ...common,
        legalName: legalName.trim() || undefined,
        countryOfIncorporation: countryOfIncorporation || undefined,
        companyType: companyType || undefined,
        companyTypeOther: companyType === "other" ? companyTypeOther.trim() || undefined : undefined,
        registrationNumber: toLatinDigits(registrationNumber).trim() || undefined,
        registrationDate: registrationDate || undefined,
        ceoFirstName: ceoFirstName.trim() || undefined,
        ceoLastName: ceoLastName.trim() || undefined,
        ceoNationality: ceoNationality || undefined,
      };
    }
    if (origin === "non_iranian") {
      return {
        ...common,
        individualOrigin: origin,
        firstName: firstName || undefined,
        lastName: lastName || undefined,
        nationality: nationality || undefined,
      };
    }
    return {
      ...common,
      individualOrigin: origin ?? undefined,
      firstName: firstName || undefined,
      lastName: lastName || undefined,
      nationalId: nationalId || undefined,
      mobile: mobile || undefined,
    };
  }, [
    category,
    origin,
    firstName,
    lastName,
    nationalId,
    mobile,
    email,
    nationality,
    legalName,
    countryOfIncorporation,
    companyType,
    companyTypeOther,
    registrationNumber,
    registrationDate,
    ceoFirstName,
    ceoLastName,
    ceoNationality,
    termsAccepted,
    shownVersions,
  ]);

  /** The server records an acceptance only of the texts in force, so the box is empty again. */
  function readTextsAgain() {
    setTermsAccepted(false);
    if (!testRegistrationOnly) reloadLegal();
    else if (testTexts) {
      const round = textsRound.current + 1;
      loadTestTexts(email.trim()).catch(() => { if (round === textsRound.current) dropTestTexts(); });
    }
  }

  /** An answer for an address that was changed meanwhile is dropped. */
  async function loadTestTexts(address: string) {
    const round = ++textsRound.current;
    const next = await readTestTexts(address);
    if (round !== textsRound.current) return;
    setEmail(address);
    setTestTexts(next);
  }

  /** Back to the address. What was typed in the other fields stays; the tick belonged to the texts and goes with them. */
  function dropTestTexts() {
    textsRound.current += 1;
    setTestTexts(null);
    setTermsAccepted(false);
  }

  async function onSubmitAddress(event: FormEvent) {
    event.preventDefault();
    clearErrors();
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setFieldErrors({ email: t(`auth:${parsed.error.issues[0]?.message ?? "emailInvalid"}`) });
      return;
    }
    setSubmitting(true);
    try {
      await loadTestTexts(email.trim());
    } catch (error) {
      const code = isAuthIntegrationError(error) ? error.code : null;
      if (code === "REGISTRATION_TEST_ONLY") setFieldErrors({ email: t("auth:registrationTestOnly") });
      else if (isAuthIntegrationError(error) && code === "VALIDATION" && (error.field === "email" || error.fieldErrors?.email)) setFieldErrors({ email: t("auth:emailInvalid") });
      else if (code === "LEGAL_TEXT_NOT_PUBLISHED") setTestTextsMissing(true);
      else if (code === "RATE_LIMITED" || code === "CHALLENGE_RESTRICTED") setFieldErrors({ email: t("auth:testAddressLimited") });
      else setFormError(t("common:serviceUnavailable"));
    } finally {
      setSubmitting(false);
    }
  }

  function clearErrors() {
    setTestTextsMissing(false);
    setLegalNotice(false);
    setFieldErrors({});
    setFormError(null);
    setDuplicateConflict(false);
    setDuplicateField(null);
    setEmailDeliveryFailed(false);
  }

  /**
   * Client Zod validation (agent.md dual-layer policy).
   * Iranian path uses national-ID checksum + Iran mobile format.
   */
  function validateDetails(): boolean {
    if (category === "individual" && origin === "iranian") {
      const parsed = iranianRegistrationDetailsSchema.safeParse({
        firstName,
        lastName,
        nationalId,
        mobile,
        email,
        termsAccepted: termsAccepted ? true : false,
      });
      if (!parsed.success) {
        const keys = zodToFieldErrors(parsed.error);
        const next: Record<string, string> = {};
        for (const [k, msg] of Object.entries(keys)) {
          next[k === "termsAccepted" ? "terms" : k] = t(`auth:${msg}`);
        }
        setFieldErrors(next);
        return false;
      }
      return true;
    }

    const next: Record<string, string> = {};
    const emailParsed = emailSchema.safeParse(email);
    if (!emailParsed.success) {
      next.email = t(`auth:${emailParsed.error.issues[0]?.message ?? "emailInvalid"}`);
    }
    if (!termsAccepted) next.terms = t("auth:termsRequired");

    if (category === "individual" && origin === "non_iranian") {
      if (!nationality) next.nationality = t("auth:selectRequired");
    }
    if (category === "legal_entity") {
      Object.assign(
        next,
        legalEntityFieldErrors(
          {
            legalName,
            countryOfIncorporation,
            companyType,
            companyTypeOther,
            registrationNumber,
            registrationDate,
            ceoFirstName,
            ceoLastName,
            ceoNationality,
          },
          (key) => t(`auth:${key}`),
        ),
      );
    }

    if (category === "legal_entity") {
      // A step answers for its own fields; the last one for all, and leads back to where one is missing.
      const last = part === COMPANY_PARTS.length - 1;
      const wrong = COMPANY_PARTS.findIndex(({ fields }, n) => (last || n === part) && fields.some((field) => next[field]));
      if (wrong < 0) return true;
      setPart(wrong);
      setFieldErrors(Object.fromEntries(Object.entries(next).filter(([field]) => COMPANY_PARTS[wrong].fields.includes(field))));
      return false;
    }

    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmitDetails(event: FormEvent) {
    event.preventDefault();
    clearErrors();
    // Validate first so a blank form (no draft yet) still shows every field error.
    if (!validateDetails()) return;
    if (category === "legal_entity" && part < COMPANY_PARTS.length - 1) {
      setPart(part + 1);
      return;
    }
    if (!draft) return;

    setSubmitting(true);
    try {
      const mobileNormalized =
        category === "individual" && origin === "iranian"
          ? normalizeIranianMobile(mobile) ?? mobile
          : draft.mobile;
      const result = await startRegistration({
        ...draft,
        mobile: mobileNormalized,
        email: draft.email.trim(),
      });
      setRegistrationRequestId(result.registrationRequestId);
      setChallengeId(result.challengeId);
      setResendSeconds(OTP_RESEND_INTERVAL_SECONDS);
      setStep("emailOtp");
    } catch (error) {
      if (isAuthIntegrationError(error) && error.code === "DUPLICATE_IDENTIFIER") {
        setDuplicateConflict(true);
        setDuplicateField(error.field ?? null);
        if (error.recovery) {
          setRecoveryPaths({
            passwordRecoveryPath: error.recovery.passwordRecoveryPath,
            usernameRecoveryPath: error.recovery.usernameRecoveryPath,
          });
        }
      } else if (isAuthIntegrationError(error) && error.code === "LEGAL_TEXT_CHANGED") {
        readTextsAgain();
        setFieldErrors({ terms: t("auth:legalTextChanged") });
      } else if (isAuthIntegrationError(error) && error.code === "LEGAL_TEXT_NOT_PUBLISHED") {
        if (testRegistrationOnly) {
          dropTestTexts();
          setTestTextsMissing(true);
        } else readTextsAgain();
      } else if (isAuthIntegrationError(error) && error.code === "EMAIL_DELIVERY_FAILED") {
        setEmailDeliveryFailed(true);
      } else if (isAuthIntegrationError(error) && error.code === "REGISTRATION_TEST_ONLY") {
        dropTestTexts();
        setFieldErrors({ email: t("auth:registrationTestOnly") });
      } else {
        setFormError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmitOtp(event: FormEvent) {
    event.preventDefault();
    clearErrors();
    if (!registrationRequestId) {
      setFormError(t("common:serviceUnavailable"));
      return;
    }
    const otpParsed = otpSchema.safeParse(otp);
    if (!otpParsed.success) {
      setFieldErrors({
        otp: t(`auth:${otpParsed.error.issues[0]?.message ?? "otpInvalid"}`),
      });
      return;
    }
    setSubmitting(true);
    try {
      const verified = await verifyRegistrationEmailOtp({
        registrationRequestId,
        code: otp,
      });
      if (verified.continuationIssued && window.isSecureContext) {
        setStep("password");
      } else {
        setStep("continuationRequired");
      }
    } catch (error) {
      if (isAuthIntegrationError(error)) {
        if (error.code === "CHALLENGE_RESTRICTED") {
          setFormError(t("auth:otpRestricted"));
        } else if (error.code === "RATE_LIMITED") {
          setFormError(t("auth:otpRateLimited"));
        } else if (error.code === "VALIDATION") {
          const msg = (error.message || "").toLowerCase();
          if (msg.includes("expired")) setFormError(t("auth:otpExpired"));
          else setFormError(t("auth:otpIncorrect"));
        } else {
          setFormError(t("common:serviceUnavailable"));
        }
      } else {
        setFormError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmitPassword(event: FormEvent) {
    event.preventDefault();
    if (!browserIsSecurePasswordContext()) {
      setFormError(t("auth:secureChannelRequiredBody"));
      return;
    }
    clearErrors();
    if (!window.isSecureContext) {
      setStep("continuationRequired");
      return;
    }
    const next: Record<string, string> = {};
    const passwordParsed = passwordSchema.safeParse(password);
    if (!passwordParsed.success) {
      next.password = t(
        `auth:${passwordParsed.error.issues[0]?.message ?? "passwordInvalid"}`,
      );
    }
    if (password !== confirmPassword) {
      next.confirmPassword = t("auth:passwordMismatch");
    }
    if (Object.keys(next).length) {
      setFieldErrors(next);
      return;
    }
    if (!registrationRequestId) {
      setFormError(t("common:serviceUnavailable"));
      return;
    }

    setSubmitting(true);
    try {
      const result = await completeRegistrationPassword({
        registrationRequestId,
        password,
      });
      if (result.accountReady) {
        setPassword("");
        setConfirmPassword("");
        setStep("accountReady");
        return;
      }
      if (!result.sessionEstablished) {
        setFormError(t("common:serviceUnavailable"));
        return;
      }
      await router.push("/dashboard");
    } catch (error) {
      if (isAuthIntegrationError(error) && (error.code === "LEGAL_TEXT_CHANGED" || error.code === "LEGAL_TEXT_NOT_PUBLISHED")) {
        restarted.current = true;
        setPassword("");
        setConfirmPassword("");
        setOtp("");
        readTextsAgain();
        setLegalNotice(true);
        setStep("category");
      } else if (
        isAuthIntegrationError(error) &&
        error.code === "VALIDATION" &&
        (error.message || "").toLowerCase().includes("password")
      ) {
        setFieldErrors({ password: t("auth:passwordInvalid") });
      } else if (isAuthIntegrationError(error) && error.code === "REGISTRATION_TEST_ONLY") {
        setFormError(t("auth:registrationTestOnly"));
      } else {
        setFormError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function onResendRegistrationOtp() {
    if (!challengeId || resendSeconds > 0) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const next = await resendAuthOtp({ challengeId });
      setChallengeId(next.challengeId);
      setResendSeconds(OTP_RESEND_INTERVAL_SECONDS);
    } catch (error) {
      if (isAuthIntegrationError(error)) {
        if (error.code === "CHALLENGE_RESTRICTED") {
          setFormError(t("auth:otpRestricted"));
        } else if (error.code === "RATE_LIMITED") {
          setFormError(t("auth:otpRateLimited"));
        } else if (error.code === "EMAIL_DELIVERY_FAILED") {
          setEmailDeliveryFailed(true);
        } else {
          setFormError(t("common:serviceUnavailable"));
        }
      } else {
        setFormError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  // Nobody is asked to accept a text that cannot be read (OD-124). For a registration that has begun, the server decides at its last step.
  const asksForTerms = step === "category" || step === "origin" || step === "details";
  const noTexts = asksForTerms && !resolvingContinuation && !publishedDocuments(documents).length;
  const asksAddress = noTexts && testRegistrationOnly;
  const held = noTexts && !testRegistrationOnly;

  return (
    <div ref={form} className={fieldStyles.stack}>
      {formError ? (
        <Alert tone="error" title={t("common:integrationGapTitle")}>
          {formError}
        </Alert>
      ) : null}
      {emailDeliveryFailed ? (
        <Alert tone="error" title={t("auth:emailDeliveryFailedTitle")}>
          <p>{t("auth:emailDeliveryFailedBody")}</p>
          <p>
            <Link href="/auth/support">{t("auth:openSupport")}</Link>
          </p>
        </Alert>
      ) : null}
      {duplicateConflict ? (
        <Alert tone="warning" title={t("auth:duplicateConflictTitle")}>
          <p>
            {t(
              duplicateField === "email"
                ? "auth:duplicateEmailBody"
                : duplicateField === "nationalId"
                  ? "auth:duplicateNationalIdBody"
                  : duplicateField === "mobile"
                    ? "auth:duplicateMobileBody"
                    : "auth:duplicateConflictBody",
            )}
          </p>
          <p>
            <Link href={recoveryPaths?.passwordRecoveryPath || "/auth/recover/password"}>
              {t("auth:forgotPassword")}
            </Link>
            {" · "}
            <Link href={recoveryPaths?.usernameRecoveryPath || "/auth/recover/username"}>
              {t("auth:forgotUsername")}
            </Link>
          </p>
        </Alert>
      ) : null}

      {resolvingContinuation && step === "category" ? (
        <p className={fieldStyles.help}>
          {t("auth:continuationChecking")}
        </p>
      ) : null}

      {testRegistrationOnly && asksForTerms && !held ? <Alert tone="warning">{t("auth:registrationTestNotice")}</Alert> : null}
      {legalNotice && !held ? <Alert tone="warning">{t("auth:legalTextRestart")}</Alert> : null}
      {held && legalState === "loading" ? <p className={fieldStyles.help} role="status">{t("common:loading")}</p> : null}
      {held && legalState === "failed" ? (
        <Alert tone="error">
          {t("common:legal.failed")}{" "}
          <Button type="button" variant="tertiary" onClick={reloadLegal}>{t("common:tryAgain")}</Button>
        </Alert>
      ) : null}
      {held && legalState === "ready" ? (
        <Alert tone="info" title={t("auth:registrationClosedTitle")}>{t("auth:registrationClosedBody")}</Alert>
      ) : null}

      {testTextsMissing ? (
        <Alert tone="info" title={t("auth:registrationClosedTitle")}>{t("auth:testTextsMissing")}</Alert>
      ) : null}
      {asksAddress ? (
        <form onSubmit={onSubmitAddress} noValidate>
          <div className={fieldStyles.stack}>
            <TextField
              id="reg-email"
              label={t("auth:email")}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              requiredLabel={requiredLabel}
              helpText={t("auth:testAddressHelp")}
              error={fieldErrors.email}
              isolateLtr
            />
            <Button type="submit" block loading={submitting}>{submitting ? t("auth:submitting") : t("common:continue")}</Button>
          </div>
        </form>
      ) : null}
      {testTexts && asksForTerms ? (
        <div className={legalStyles.address}>
          <p ref={addressLine} id="reg-address" tabIndex={-1}>{t("auth:email")}: <bdi dir="ltr">{email}</bdi></p>
          <Button type="button" variant="tertiary" disabled={submitting} onClick={() => { clearErrors(); dropTestTexts(); }}>{t("auth:changeAddress")}</Button>
        </div>
      ) : null}

      {step === "category" && !resolvingContinuation && !noTexts ? (
        <div className={fieldStyles.stack} role="group" aria-labelledby="reg-question">
          <p id="reg-question" className={fieldStyles.question}>
            {t("auth:categoryTitle")}
          </p>
          <Button
            type="button"
            variant="secondary"
            block
            onClick={() => {
              setCategory("individual");
              setStep("origin");
            }}
          >
            {t("auth:categoryIndividual")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            block
            onClick={() => {
              setCategory("legal_entity");
              setOrigin(null);
              shownPart.current = 0;
              setPart(0);
              setStep("details");
            }}
          >
            {t("auth:categoryLegal")}
          </Button>
        </div>
      ) : null}

      {step === "origin" && !noTexts ? (
        <div className={fieldStyles.stack} role="group" aria-labelledby="reg-question">
          <p id="reg-question" className={fieldStyles.question}>
            {t("auth:individualOriginTitle")}
          </p>
          <Button
            type="button"
            variant="secondary"
            block
            onClick={() => {
              setOrigin("iranian");
              setStep("details");
            }}
          >
            {t("auth:iranianIndividual")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            block
            onClick={() => {
              setOrigin("non_iranian");
              setStep("details");
            }}
          >
            {t("auth:nonIranianIndividual")}
          </Button>
          <Button type="button" variant="tertiary" onClick={() => setStep("category")}>
            {t("common:back")}
          </Button>
        </div>
      ) : null}

      {step === "details" && !noTexts ? (
        <form onSubmit={onSubmitDetails} noValidate>
          <div className={fieldStyles.stack}>
            {category === "individual" && origin === "iranian" ? (
              <>
                <TextField
                  id="reg-first-name"
                  label={t("auth:firstName")}
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  required
                  requiredLabel={requiredLabel}
                  error={fieldErrors.firstName}
                  autoComplete="given-name"
                />
                <TextField
                  id="reg-last-name"
                  label={t("auth:lastName")}
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  required
                  requiredLabel={requiredLabel}
                  error={fieldErrors.lastName}
                  autoComplete="family-name"
                />
                <TextField
                  id="reg-national-id"
                  label={t("auth:nationalId")}
                  value={nationalId}
                  onChange={(e) => setNationalId(toLatinDigits(e.target.value))}
                  required
                  requiredLabel={requiredLabel}
                  error={fieldErrors.nationalId}
                  isolateLtr
                  inputMode="numeric"
                  autoComplete="off"
                />
                <TextField
                  id="reg-mobile"
                  label={t("auth:mobile")}
                  value={mobile}
                  onChange={(e) => setMobile(toLatinDigits(e.target.value))}
                  required
                  requiredLabel={requiredLabel}
                  helpText={t("auth:mobileHelp")}
                  error={fieldErrors.mobile}
                  isolateLtr
                  inputMode="tel"
                  autoComplete="tel"
                />
              </>
            ) : null}

            {category === "individual" && origin === "non_iranian" ? (
              <SelectField
                id="reg-nationality"
                label={t("auth:nationality")}
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
                options={foreignNationalityOptions}
                placeholder={t("auth:selectCountry")}
                required
                requiredLabel={requiredLabel}
                error={fieldErrors.nationality}
              />
            ) : null}

            {category === "legal_entity" ? (
              <>
                <p ref={partTitle} id="reg-part" tabIndex={-1} className={fieldStyles.question}>
                  {t("auth:partOf", { n: formatInteger(part + 1, clockLocale), total: formatInteger(COMPANY_PARTS.length, clockLocale), title: t(testTexts && part === COMPANY_PARTS.length - 1 ? "auth:termsSection" : COMPANY_PARTS[part].title) })}
                </p>
                {part === 0 ? <div role="group" aria-labelledby="reg-part" className={fieldStyles.stack}>
                  <TextField
                    id="reg-legal-name"
                    label={t("auth:legalName")}
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    required
                    requiredLabel={requiredLabel}
                    helpText={t("auth:legalNameHelp")}
                    error={fieldErrors.legalName}
                    autoComplete="organization"
                    maxLength={200}
                  />
                  <SelectField
                    id="reg-country"
                    label={t("auth:countryOfIncorporation")}
                    value={countryOfIncorporation}
                    onChange={(e) => setCountryOfIncorporation(e.target.value)}
                    options={allCountryOptions}
                    placeholder={t("auth:selectCountry")}
                    required
                    requiredLabel={requiredLabel}
                    error={fieldErrors.countryOfIncorporation}
                  />
                  <SelectField
                    id="reg-company-type"
                    label={t("auth:companyType")}
                    value={companyType}
                    onChange={(e) => setCompanyType(e.target.value as CompanyType | "")}
                    options={COMPANY_TYPES.map((value) => ({ value, label: t(`auth:companyTypes.${value}`) }))}
                    placeholder={t("auth:selectCompanyType")}
                    required
                    requiredLabel={requiredLabel}
                    error={fieldErrors.companyType}
                  />
                  {companyType === "other" ? (
                    <TextField
                      id="reg-company-type-other"
                      label={t("auth:companyTypeOther")}
                      value={companyTypeOther}
                      onChange={(e) => setCompanyTypeOther(e.target.value)}
                      required
                      requiredLabel={requiredLabel}
                      error={fieldErrors.companyTypeOther}
                      maxLength={100}
                    />
                  ) : null}
                  <TextField
                    id="reg-registration-number"
                    label={t("auth:registrationNumber")}
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value)}
                    required
                    requiredLabel={requiredLabel}
                    helpText={t("auth:registrationNumberHelp")}
                    error={fieldErrors.registrationNumber}
                    isolateLtr
                    maxLength={50}
                    autoComplete="off"
                  />
                  <DateField
                    id="reg-registration-date"
                    label={t("auth:registrationDate")}
                    value={registrationDate}
                    onChange={setRegistrationDate}
                    locale={router.locale ?? "fa"}
                    labels={dateFieldLabels(t)}
                    max={todayIso()}
                    optionalLabel={t("common:optional")}
                    helpText={t("auth:registrationDateHelp")}
                    error={fieldErrors.registrationDate}
                  />
                  {companyNoteKey ? <Alert tone="info">{t(companyNoteKey)}</Alert> : null}
                </div> : null}
                {part === 1 ? <div role="group" aria-labelledby="reg-part" className={fieldStyles.stack}>
                  <TextField
                    id="reg-ceo-first-name"
                    label={t("auth:ceoFirstName")}
                    value={ceoFirstName}
                    onChange={(e) => setCeoFirstName(e.target.value)}
                    required
                    requiredLabel={requiredLabel}
                    error={fieldErrors.ceoFirstName}
                    maxLength={100}
                    autoComplete="off"
                  />
                  <TextField
                    id="reg-ceo-last-name"
                    label={t("auth:ceoLastName")}
                    value={ceoLastName}
                    onChange={(e) => setCeoLastName(e.target.value)}
                    required
                    requiredLabel={requiredLabel}
                    error={fieldErrors.ceoLastName}
                    maxLength={100}
                    autoComplete="off"
                  />
                  <SelectField
                    id="reg-ceo-nationality"
                    label={t("auth:ceoNationality")}
                    value={ceoNationality}
                    onChange={(e) => setCeoNationality(e.target.value)}
                    options={allCountryOptions}
                    placeholder={t("auth:selectCountry")}
                    required
                    requiredLabel={requiredLabel}
                    helpText={t("auth:ceoNationalityHelp")}
                    error={fieldErrors.ceoNationality}
                  />
                </div> : null}
              </>
            ) : null}

            {category !== "legal_entity" || part === COMPANY_PARTS.length - 1 ? <>
            {testTexts ? <TestTexts documents={testTexts} locale={clockLocale} /> : <TextField
              id="reg-email"
              label={t("auth:email")}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              requiredLabel={requiredLabel}
              error={fieldErrors.email}
              isolateLtr
            />}

            <CheckboxField
              id="reg-terms"
              label={t(testTexts ? "auth:testTermsLabel" : "auth:termsLabel")}
              checked={termsAccepted}
              onChange={(on) => { setTermsAccepted(on); setShownVersions({ ...acceptedVersions(documents), legalLanguage: clockLocale, ...(testTexts ? { testTexts: true } : {}) }); }}
              required
              error={fieldErrors.terms}
            />
            {testTexts ? null : <LegalLinks documents={documents} />}

            <Alert tone="info">{t("auth:limitedAccessNote")}</Alert>
            </> : null}

            <Button type="submit" block loading={submitting}>
              {submitting
                ? t("auth:submitting")
                : t(category === "legal_entity" && part < COMPANY_PARTS.length - 1 ? "common:continue" : "auth:sendVerification")}
            </Button>
            <Button
              type="button"
              variant="tertiary"
              disabled={submitting}
              onClick={() => {
                clearErrors();
                if (category === "legal_entity" && part > 0) setPart(part - 1);
                else setStep(category === "individual" ? "origin" : "category");
              }}
            >
              {t("common:back")}
            </Button>
          </div>
        </form>
      ) : null}

      {step === "emailOtp" ? (
        <form onSubmit={onSubmitOtp} noValidate>
          <div className={fieldStyles.stack}>
            <Alert tone="info" title={t("auth:emailOtpTitle")}>
              {t("auth:emailOtpSubtitle")}
            </Alert>
            <OtpField
              id="reg-otp"
              label={t("auth:otp")}
              value={otp}
              onChange={setOtp}
              required
              requiredLabel={requiredLabel}
              helpText={`${t("auth:otpHelp")} ${t("auth:otpPasteHint")}`}
              error={fieldErrors.otp}
            />
            <Button type="submit" block loading={submitting}>
              {submitting ? t("auth:verifying") : t("auth:verifyCode")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              block
              disabled={submitting || resendSeconds > 0 || !challengeId}
              onClick={onResendRegistrationOtp}
            >
              {resendSeconds > 0
                ? t("auth:resendAvailableIn", {
                    time: formatRemaining(resendSeconds, clockLocale),
                  })
                : t("auth:resendCode")}
            </Button>
            <Button type="button" variant="tertiary" onClick={() => setStep("details")}>
              {t("common:back")}
            </Button>
          </div>
        </form>
      ) : null}

      {step === "continuationRequired" ? (
        <Alert tone="warning" title={t("auth:continuationRequiredTitle")}>
          {t("auth:continuationRequiredBody")}
        </Alert>
      ) : null}

      {step === "unavailable" ? (
        <Alert tone="warning" title={t("auth:continuationUnavailableTitle")}>
          {t("auth:continuationUnavailableBody")}
        </Alert>
      ) : null}

      {step === "password" ? (
        <SecurePasswordGate
          insecure={
            <Alert tone="info" title={t("auth:secureChannelRequiredTitle")}>
              {t("auth:secureChannelRequiredBody")}
            </Alert>
          }
        >
        <form onSubmit={onSubmitPassword} noValidate>
          <div className={fieldStyles.stack}>
            <Alert tone="info" title={t("auth:createPasswordTitle")}>
              {t("auth:createPasswordSubtitle")}
            </Alert>
            <PasswordField
              id="reg-password"
              label={t("auth:password")}
              value={password}
              onChange={setPassword}
              required
              requiredLabel={requiredLabel}
              helpText={t("auth:passwordRules")}
              error={fieldErrors.password}
              autoComplete="new-password"
            />
            <PasswordField
              id="reg-password-confirm"
              label={t("auth:confirmPassword")}
              value={confirmPassword}
              onChange={setConfirmPassword}
              required
              requiredLabel={requiredLabel}
              error={fieldErrors.confirmPassword}
              autoComplete="new-password"
            />
            <Button type="submit" block loading={submitting}>
              {submitting ? t("auth:submitting") : t("auth:createAccount")}
            </Button>
          </div>
        </form>
        </SecurePasswordGate>
      ) : null}

      {step === "accountReady" ? (
        <Alert tone="info" title={t("auth:accountReadyTitle")}>
          <p>{t("auth:accountReadyBody")}</p>
          <p>
            <Link href="/auth/login">{t("auth:goToSignIn")}</Link>
          </p>
        </Alert>
      ) : null}

      {step === "complete" ? (
        <Alert tone="success" title={t("auth:registrationCompleteTitle")}>
          {t("auth:registrationCompleteBody")}
        </Alert>
      ) : null}
    </div>
  );
}

