import { useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import type { ConsentKind, EvidenceFileState } from "@/lib/auth/api";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FileField, fileFieldLabels } from "@/components/ui/FileField";
import { IconCheck } from "@/components/icons/MaterialIcon";
import { ConsentGate } from "./ConsentGate";
import styles from "./verification.module.css";

const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
/** The server enforces it; this only avoids a doomed upload. */
const FILE_MAX_BYTES = 10_485_760;

type EvidenceFileProps = {
  id: string;
  label: string;
  state: EvidenceFileState;
  uploadsOpen: boolean;
  /** The notice that has to be accepted before the file is chosen. */
  consent: ConsentKind;
  send: (file: File) => Promise<unknown>;
  busy: string | null;
  run: (key: string, action: () => Promise<{ text: string; advance: boolean }>) => Promise<void>;
  consentRound: number;
};

/** The one file that belongs to submitted details. No page shows a file again; only its state is known here. */
export function EvidenceFile({ id, label, state, uploadsOpen, consent, send, busy, run, consentRound }: EvidenceFileProps) {
  const { t } = useTranslation(["verification", "common"]);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);

  if (state === "clean") return <p className={styles.done}><IconCheck decorative />{t("verification:foreignCompany.fileClean", { file: label })}</p>;
  if (state === "scanning") return <Alert tone="info">{t("verification:foreignCompany.fileScanning", { file: label })}</Alert>;
  const refused = state === "infected" ? <Alert tone="error">{t("verification:foreignCompany.fileRefused", { file: label })}</Alert> : null;
  if (!uploadsOpen) return <>{refused}<Alert tone="info">{t("verification:foreignCompany.uploadsClosed", { file: label })}</Alert></>;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const wrong = !file ? "fileRequired" : !FILE_TYPES.includes(file.type) ? "fileType" : file.size > FILE_MAX_BYTES ? "fileSize" : null;
    setError(wrong ? t(`verification:foreignCompany.${wrong}`) : undefined);
    // After the error is on the page, so that a screen reader reads it with the field.
    if (wrong) window.requestAnimationFrame(() => document.getElementById(id)?.focus());
    if (wrong || !file) return;
    void run("file", async () => {
      await send(file);
      return { text: t("verification:foreignCompany.fileSent", { file: label }), advance: true };
    });
  };
  const form = (
    <form onSubmit={onSubmit} className={styles.form} noValidate>
      {refused}
      <FileField
        id={id}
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
  return <ConsentGate kind={consent} round={consentRound}>{form}</ConsentGate>;
}
