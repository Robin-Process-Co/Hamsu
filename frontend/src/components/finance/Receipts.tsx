import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { ErrorText, Instant } from "@/components/market/MarketParts";
import styles from "@/components/market/market.module.css";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FileField, fileFieldLabels } from "@/components/ui/FileField";
import { TextField } from "@/components/ui/TextField";
import { useAsksBeforeLeaving } from "@/lib/auth/sessionHold";
import { financeApi } from "@/lib/finance/api";
import { closedKey, fileProblem, receiptState, receiptTry, receiptUnknown, RECEIPT_MAX_BYTES, REFERENCE_MAX_LENGTH, rejectionKey } from "@/lib/finance/invoices";
import type { OwnReceipts, PayerReceipt } from "@/lib/finance/types";
import { isMarketApiError, newIdempotencyKey } from "@/lib/market/api";
import { ACCEPT_ATTRIBUTE, formatBytes, uploadContentType } from "@/lib/market/catalog";

/** The receipts already sent, newest first. A new receipt never changes an earlier one (D-300). */
export function ReceiptList({ receipts, outstanding }: { receipts: readonly PayerReceipt[]; outstanding: boolean }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  if (receipts.length === 0) return <p className={styles.note}>{t("market:finance.noReceipts")}</p>;
  return (
    <ul className={styles.documentList}>
      {[...receipts].reverse().map((receipt) => {
        const state = receiptState(receipt.reviewStatus);
        return (
          <li key={receipt.receiptId} className={styles.documentRow}>
            <div className={styles.documentName}>
              <Instant iso={receipt.uploadedAt} />
              <small>
                {t("market:finance.reference")}{": "}
                {receipt.transactionReference ? <bdi>{receipt.transactionReference}</bdi> : t("market:finance.noReference")}
              </small>
              {receipt.reviewStatus === "rejected" ? (
                <p className={`${styles.fieldError} ${styles.reviewReason}`} dir="auto">
                  {receipt.rejectionReasonText?.[locale === "en" ? "en" : "fa"] || t(`market:finance.rejection.${rejectionKey(receipt.rejectionReason)}`)}
                </p>
              ) : null}
              {receipt.reviewStatus === "accepted_for_confirmation" && outstanding ? <p className={styles.note}>{t("market:finance.acceptedNotPaid")}</p> : null}
            </div>
            <div className={styles.badges}>
              <span className={`${styles.badge} ${styles[`tone_${state.tone}`]}`}>{t(`market:finance.receiptStatus.${state.key}`)}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

type FormProps = {
  invoiceId: string;
  /** False when a new attempt starts, so that an older success does not stand beside its failure. */
  onSent: (sent: boolean) => void;
  /** The receipts are read again; true when an answer came. */
  onReload: () => Promise<boolean>;
  onEdited: (edited: boolean) => void;
};

function ReceiptForm({ invoiceId, onSent, onReload, onEdited }: FormProps) {
  const { t } = useTranslation(["market", "common"]);
  const { locale = "fa" } = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [fileMissing, setFileMissing] = useState(false);
  const [unknown, setUnknown] = useState(false);
  /** One key for one file and reference: sending the same again after a lost answer is never recorded twice. */
  const tries = useRef(new Map<string, { key: string; unknown: boolean }>());
  /** A new number gives a new file input: the browser reports no change when the same file is chosen again. */
  const [round, setRound] = useState(0);

  const edited = file !== null || reference !== "";
  // A bank receipt is not kept beyond the session, so the shell only asks before it is lost.
  useAsksBeforeLeaving(edited);
  useEffect(() => {
    onEdited(edited);
    return () => onEdited(false);
  }, [edited, onEdited]);

  const contentType = file ? uploadContentType(file.name) : null;
  const problem = file ? fileProblem(file, contentType) : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!file || !contentType || problem) {
      setFileMissing(!file);
      document.getElementById("receipt-file")?.focus();
      return;
    }
    const said = reference.trim();
    const name = receiptTry(file, said);
    const attempt = tries.current.get(name) ?? { key: newIdempotencyKey(), unknown: false };
    tries.current.set(name, attempt);
    setBusy(true);
    setError(null);
    setUnknown(false);
    onSent(false);
    try {
      await financeApi.sendReceipt(invoiceId, { file, contentType, reference: said }, attempt.key);
      tries.current.delete(name);
      setFile(null);
      setReference("");
      setRound((n) => n + 1);
      onSent(true);
      await onReload();
    } catch (err) {
      const code = isMarketApiError(err) ? err.code : null;
      if (code === "REQUEST_ID_REUSED") tries.current.delete(name);
      const open = isMarketApiError(err) && receiptUnknown(err, attempt.unknown);
      // Once open, it stays so for this receipt until the service has answered it.
      attempt.unknown ||= open;
      // The list is read before the message appears, so that the message can point at it.
      if (open || code === "INVOICE_NOT_OPEN" || code === "RECEIPT_LIMIT_REACHED") await onReload();
      setError(err);
      setUnknown(open);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <h3 className={styles.panelTitle}>{t("market:finance.sendTitle")}</h3>
      {unknown ? <Alert tone="warning" title={t("market:finance.unknownTitle")}>{t("market:finance.unknownBody")}</Alert> : null}
      {error && !unknown ? <Alert tone="error"><ErrorText error={error} /></Alert> : null}
      <div className={styles.fieldGrid}>
        <FileField
          key={round}
          id="receipt-file"
          label={t("market:finance.fileLabel")}
          labels={fileFieldLabels(t)}
          file={file}
          onChange={(next) => { setFile(next); setFileMissing(false); setError(null); setUnknown(false); }}
          accept={ACCEPT_ATTRIBUTE}
          required
          requiredLabel={t("market:required")}
          helpText={t("market:finance.fileHelp", { size: formatBytes(RECEIPT_MAX_BYTES, locale) })}
          error={problem ? t(`market:finance.file.${problem}`) : fileMissing ? t("market:finance.file.missing") : undefined}
          disabled={busy}
        />
        <TextField
          id="receipt-reference"
          label={t("market:finance.reference")}
          optionalLabel={t("market:optional")}
          helpText={t("market:finance.referenceHelp")}
          maxLength={REFERENCE_MAX_LENGTH}
          autoComplete="off"
          isolateLtr
          value={reference}
          disabled={busy}
          onChange={(event) => setReference(event.target.value)}
        />
      </div>
      <div className={styles.actions}>
        <Button type="submit" loading={busy}>{t("market:finance.send")}</Button>
      </div>
    </form>
  );
}

/** Sending and following the receipts of one invoice. Whether one can be sent is the service's answer alone. */
export function ReceiptPanel(props: { data: OwnReceipts; outstanding: boolean; onReload: () => Promise<boolean>; onEdited: (edited: boolean) => void }) {
  const { t } = useTranslation("market");
  const { data } = props;
  const [sent, setSent] = useState(false);
  return (
    <div className={styles.stack}>
      {sent ? <Alert tone="success" title={t("market:finance.sentTitle")}>{t("market:finance.sentBody")}</Alert> : null}
      {data.upload.open
        ? <ReceiptForm invoiceId={data.invoiceId} onSent={setSent} onReload={props.onReload} onEdited={props.onEdited} />
        : <Alert tone="info">{t(`market:finance.closed.${closedKey(data.upload.reason)}`)}</Alert>}
      <h3 className={styles.panelTitle}>{t("market:finance.receiptsTitle")}</h3>
      <ReceiptList receipts={data.receipts} outstanding={props.outstanding} />
    </div>
  );
}
