import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  VerificationRequestError,
  submitForeignCompany,
  submitForeignCompanyFile,
  type ForeignCompanySubmission,
  type ForeignCompanyView,
  type SessionMeResponse,
} from "@/lib/auth/api";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FileField, fileFieldLabels } from "@/components/ui/FileField";
import { TextField } from "@/components/ui/TextField";
import { IconCheck } from "@/components/icons/MaterialIcon";
import { toLatinDigits } from "@/lib/validation/iran";
import { FOREIGN_FILE_OF, foreignDetailsOpen, type ForeignStepId, type JourneyStep, type StepId } from "./journeyModel";
import { ConsentGate } from "./ConsentGate";
import { EMPTY_PASSPORT, PassportFields, passportErrors, passportSubmission, type PassportValues } from "./PassportFields";
import styles from "./verification.module.css";

const COMPANY_FIELDS = ["registeredName", "registrationNumber", "registrationAuthority"] as const;
type CompanyField = (typeof COMPANY_FIELDS)[number];
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
/** The server enforces it; this only avoids a doomed upload. */
const FILE_MAX_BYTES = 10_485_760;

/** What was typed, kept while the applicant moves between the steps. In memory only: it is identity data. */
export type ForeignCompanyDraft = {
  company: Record<CompanyField, string>;
  /** Fields of the company step that are wrong, also when the last step finds it. */
  companyErrors: Partial<Record<CompanyField, string>>;
  passport: PassportValues;
};
export const EMPTY_FOREIGN_DRAFT: ForeignCompanyDraft = {
  company: { registeredName: "", registrationNumber: "", registrationAuthority: "" }, companyErrors: {}, passport: EMPTY_PASSPORT,
};
export const hasDraft = (draft: ForeignCompanyDraft): boolean =>
  [...Object.values(draft.company), ...Object.values(draft.passport)].some(Boolean);

function companyErrors(company: ForeignCompanyDraft["company"], t: (key: string) => string): ForeignCompanyDraft["companyErrors"] {
  const wrong: ForeignCompanyDraft["companyErrors"] = {};
  for (const field of COMPANY_FIELDS) {
    if (!company[field].trim()) wrong[field] = t("verification:passport.required");
    else if (field !== "registrationNumber" && !/\p{L}/u.test(company[field])) wrong[field] = t("verification:foreignCompany.textInvalid");
  }
  if (!wrong.registrationNumber && !/^[0-9A-Za-z][0-9A-Za-z/\-. ]*$/.test(toLatinDigits(company.registrationNumber).trim())) {
    wrong.registrationNumber = t("verification:foreignCompany.registrationNumberInvalid");
  }
  return wrong;
}

type Props = {
  me: SessionMeResponse;
  view: ForeignCompanyView;
  step: JourneyStep & { id: ForeignStepId };
  draft: ForeignCompanyDraft;
  onDraft: (draft: ForeignCompanyDraft) => void;
  onGoTo: (id: StepId) => void;
  busy: string | null;
  run: (key: string, action: () => Promise<{ text: string; advance: boolean }>) => Promise<void>;
  fieldError: { field: string; text: string } | null;
  consentRound: number;
  onInvalid: (form: HTMLFormElement) => void;
  /** Correction request, state and result of the last request, as on every other step. */
  notes: ReactNode;
  feedback: ReactNode;
};

/** The three steps of a company registered outside Iran: details, passport of the CEO, and one file for each step. */
export function ForeignCompanyPanel({ me, view, step, draft, onDraft, onGoTo, busy, run, fieldError, consentRound, onInvalid, notes, feedback }: Props) {
  const { t } = useTranslation(["verification", "common"]);
  const [passportWrong, setPassportWrong] = useState<Record<string, string>>({});
  const disabled = Boolean(busy);
  const companyOpen = foreignDetailsOpen(me, "foreign_company");
  const ceoOpen = foreignDetailsOpen(me, "foreign_ceo");

  if (!view.ceoStepAvailable && !view.submitted) {
    return <div className={styles.panelBody}><Alert tone="info" title={t("verification:journey.unavailableTitle")}>{t("verification:foreignCompany.ceoNotYet")}</Alert></div>;
  }

  /** The details of every returned step go together; what is not open stays as it was submitted. */
  const send = () => run("foreign", async () => {
    const input: ForeignCompanySubmission = {
      ...(companyOpen ? Object.fromEntries(COMPANY_FIELDS.map((field) => [field, draft.company[field].trim()])) : {}),
      ...(ceoOpen ? { ceoPassport: passportSubmission(draft.passport) } : {}),
    };
    try {
      await submitForeignCompany(input);
    } catch (err) {
      const field = err instanceof VerificationRequestError ? COMPANY_FIELDS.find((name) => name === err.field) : undefined;
      if (field) onDraft({ ...draft, companyErrors: { [field]: t("verification:foreignCompany.fieldRefused") } });
      throw err;
    }
    onDraft(EMPTY_FOREIGN_DRAFT);
    return { text: t("verification:journey.submittedForReview"), advance: true };
  });

  const onCompany = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const wrong = companyErrors(draft.company, t);
    onDraft({ ...draft, companyErrors: wrong });
    if (Object.keys(wrong).length) onInvalid(event.currentTarget);
    else if (ceoOpen) onGoTo("foreign_ceo");
    else void send();
  };
  const onPassport = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const wrong = passportErrors(draft.passport, t);
    setPassportWrong(wrong);
    if (Object.keys(wrong).length) onInvalid(event.currentTarget);
    else void send();
  };

  let body: ReactNode = null;
  if (step.actionable && step.id === "foreign_company" && companyOpen) {
    body = (
      <ConsentGate kind="company_documents" round={consentRound}>
        <form onSubmit={onCompany} className={styles.form} noValidate>
          {COMPANY_FIELDS.map((field) => (
            <TextField
              key={field}
              id={`foreign-${field}`}
              label={t(`verification:foreignCompany.${field}`)}
              helpText={t(`verification:foreignCompany.${field}Help`)}
              value={draft.company[field]}
              onChange={(e) => onDraft({ ...draft, company: { ...draft.company, [field]: e.target.value } })}
              maxLength={field === "registrationNumber" ? 50 : 200}
              autoComplete="off"
              required
              isolateLtr
              disabled={disabled}
              error={draft.companyErrors[field]}
            />
          ))}
          <div className={styles.actions}>
            <Button type="submit" loading={busy === "foreign"} disabled={disabled}>
              {ceoOpen ? t("verification:foreignCompany.toPassport") : t("verification:journey.resubmit")}
            </Button>
          </div>
        </form>
      </ConsentGate>
    );
  } else if (step.actionable && step.id === "foreign_ceo" && ceoOpen) {
    // The company details are sent with the passport, so they have to be there first.
    const companyMissing = companyOpen && (Object.keys(draft.companyErrors).length > 0 || Object.keys(companyErrors(draft.company, t)).length > 0);
    body = companyMissing ? (
      <>
        <Alert tone="warning">{t("verification:foreignCompany.companyFirst")}</Alert>
        <div className={styles.actions}>
          <Button onClick={() => onGoTo("foreign_company")}>{t("verification:foreignCompany.toCompany")}</Button>
        </div>
      </>
    ) : (
      <ConsentGate kind="passport" round={consentRound}>
        <form onSubmit={onPassport} className={`${styles.form} ${styles.passportForm}`} noValidate>
          <PassportFields
            values={draft.passport}
            onChange={(part) => onDraft({ ...draft, passport: { ...draft.passport, ...part } })}
            errorOf={(field) => passportWrong[field] ?? (fieldError?.field === field ? fieldError.text : undefined)}
            disabled={disabled}
            ceo
          />
          <p className={styles.privacy}>{t("verification:foreignCompany.privacy")}</p>
          <div className={styles.actions}>
            <Button type="submit" loading={busy === "foreign"} disabled={disabled}>
              {t(step.state === "correction_required" ? "verification:journey.resubmit" : "verification:foreignCompany.submit")}
            </Button>
          </div>
        </form>
      </ConsentGate>
    );
  } else if (step.id === "foreign_authority" && step.state === "correction_required") {
    const first = companyOpen ? "foreign_company" : ceoOpen ? "foreign_ceo" : null;
    body = (
      <>
        <p className={styles.muted}>{t(first ? "verification:foreignCompany.resendWithOthers" : "verification:foreignCompany.resendAuthority")}</p>
        <div className={styles.actions}>
          {first
            ? <Button onClick={() => onGoTo(first)}>{t("verification:journey.action.correct")}</Button>
            : <Button loading={busy === "foreign"} disabled={disabled} onClick={() => void send()}>{t("verification:foreignCompany.reopen")}</Button>}
        </div>
      </>
    );
  } else if (view.submitted && (step.state === "current" || step.state === "awaiting_review")) {
    body = (
      <>
        {step.state === "current" && step.id !== "foreign_authority" ? (
          <p className={styles.done}><IconCheck decorative />{t(`verification:journey.step.${step.id}.done`)}</p>
        ) : null}
        <StepFile view={view} id={step.id} busy={busy} run={run} consentRound={consentRound} />
      </>
    );
  }

  return (
    <div className={styles.panelBody}>
      {notes}
      {feedback}
      {body}
    </div>
  );
}

/** The one file of a submitted step. No page shows a file again; only its state is known here. */
function StepFile({ view, id, busy, run, consentRound }: Pick<Props, "view" | "busy" | "run" | "consentRound"> & { id: ForeignStepId }) {
  const { t } = useTranslation(["verification", "common"]);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const name = FOREIGN_FILE_OF[id];
  const state = view.files[name];
  const label = t(`verification:foreignCompany.file.${name}`);

  if (state === "clean") return <p className={styles.done}><IconCheck decorative />{t("verification:foreignCompany.fileClean", { file: label })}</p>;
  if (state === "scanning") return <Alert tone="info">{t("verification:foreignCompany.fileScanning", { file: label })}</Alert>;
  if (!view.uploadsOpen) return <Alert tone="info">{t("verification:foreignCompany.uploadsClosed", { file: label })}</Alert>;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const wrong = !file ? "fileRequired" : !FILE_TYPES.includes(file.type) ? "fileType" : file.size > FILE_MAX_BYTES ? "fileSize" : null;
    setError(wrong ? t(`verification:foreignCompany.${wrong}`) : undefined);
    if (wrong || !file) return;
    void run("file", async () => {
      await submitForeignCompanyFile(name, file);
      return { text: t("verification:foreignCompany.fileSent", { file: label }), advance: true };
    });
  };
  const form = (
    <form onSubmit={onSubmit} className={styles.form} noValidate>
      {state === "infected" ? <Alert tone="error">{t("verification:foreignCompany.fileRefused", { file: label })}</Alert> : null}
      <FileField
        id={`file-${name}`}
        label={label}
        labels={fileFieldLabels(t)}
        file={file}
        onChange={(chosen) => { setFile(chosen); setError(undefined); }}
        accept={FILE_TYPES.join(",")}
        required
        helpText={t("verification:foreignCompany.fileHelp")}
        error={error}
        disabled={Boolean(busy)}
      />
      <div className={styles.actions}>
        <Button type="submit" loading={busy === "file"} disabled={Boolean(busy)}>{t("verification:foreignCompany.sendFile")}</Button>
      </div>
    </form>
  );
  return <ConsentGate kind={name === "ceo-passport" ? "passport" : "company_documents"} round={consentRound}>{form}</ConsentGate>;
}
