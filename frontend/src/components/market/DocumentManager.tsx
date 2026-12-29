import { useRouter } from "next/router";
import { useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { marketApi, marketApiBase } from "@/lib/market/api";
import { ACCEPT_ATTRIBUTE, formatBytes, labelOf, uploadContentType } from "@/lib/market/catalog";
import type { DocumentLimits, MarketDocument, OpportunityDocumentRequirement } from "@/lib/market/types";
import { ErrorText } from "./MarketParts";
import styles from "./market.module.css";

/** Opens one file through a short-lived signed address. Every request is recorded by the server. */
export function DownloadButton({ document: item, label }: { document: MarketDocument; label?: string }) {
  const { t } = useTranslation("market");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function open() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await marketApi.requestDownload(item.documentId);
      // A download link, not a navigation: the page stays, so nothing asks about typed text.
      const link = window.document.createElement("a");
      link.href = `${marketApiBase()}${url}`;
      link.download = "";
      link.click();
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  }
  return (
    <>
      <button type="button" className={styles.textButton} disabled={busy} onClick={() => void open()}>
        {label ?? t("market:documents.download")}
        <span className="visually-hidden"> {item.title || item.filename || ""}</span>
      </button>
      {error ? <span className={styles.fieldError} role="alert"><ErrorText error={error} /></span> : null}
    </>
  );
}

const SCAN_TONE = { pending: "warning", failed: "warning", clean: "success", infected: "error" } as const;
const REVIEW_TONE = { pending: "neutral", approved: "success", rejected: "error" } as const;

function DocumentRow(props: { item: MarketDocument; editable: boolean; showReview: boolean; onChanged: () => void }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const { item } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await marketApi.removeDocument(item.documentId);
      props.onChanged();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <li className={styles.documentRow}>
      <div className={styles.documentName}>
        <bdi>{item.title || item.filename || t("market:documents.unnamed")}</bdi>
        <small>{item.contentType === "application/pdf" ? "PDF" : t("market:documents.image")} · {formatBytes(item.sizeBytes, locale)}</small>
      </div>
      <div className={styles.badges}>
        {item.scanStatus ? <span className={`${styles.badge} ${styles[`tone_${SCAN_TONE[item.scanStatus]}`]}`}>{t(`market:documents.scan.${item.scanStatus}`)}</span> : null}
        {props.showReview && item.reviewStatus ? (
          <span className={`${styles.badge} ${styles[`tone_${REVIEW_TONE[item.reviewStatus]}`]}`}>{t(`market:documents.review.${item.reviewStatus}`)}</span>
        ) : null}
        {item.inherited ? <span className={`${styles.badge} ${styles.tone_neutral}`}>{t("market:documents.inherited")}</span> : null}
      </div>
      <div className={styles.documentActions}>
        {item.scanStatus === undefined || item.scanStatus === "clean" ? <DownloadButton document={item} /> : null}
        {props.editable ? (
          <button type="button" className={styles.textButton} disabled={busy} onClick={() => void remove()}>
            {t("market:documents.remove")}<span className="visually-hidden"> {item.title || item.filename || ""}</span>
          </button>
        ) : null}
      </div>
      {item.reviewStatus === "rejected" && item.reviewReason ? <p className={styles.fieldError}>{t("market:documents.rejectedBecause")} {item.reviewReason}</p> : null}
      {error ? <p className={styles.fieldError} role="alert"><ErrorText error={error} /></p> : null}
    </li>
  );
}

function UploadControl(props: { id: string; label: string; onFile: (file: File) => Promise<void> }) {
  const { t } = useTranslation("market");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={input}
        id={props.id}
        type="file"
        className="visually-hidden"
        accept={ACCEPT_ATTRIBUTE}
        aria-label={props.label}
        tabIndex={-1}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          await props.onFile(file);
          setBusy(false);
        }}
      />
      <Button variant="secondary" loading={busy} onClick={() => input.current?.click()}>
        {t("market:documents.choose")}<span className="visually-hidden"> — {props.label}</span>
      </Button>
    </>
  );
}

type Props = {
  opportunityId: string;
  /** `opportunity`: the organizer's documents of a draft. `offer`: one participant's evidence. */
  kind: "opportunity" | "offer";
  requirements: OpportunityDocumentRequirement[];
  documents: MarketDocument[];
  /** False once the draft was submitted, or once offers are closed. */
  editable: boolean;
  onChanged: () => void;
  /** Published byte limits from the document list; absent or null values skip the early check. */
  limits?: DocumentLimits;
};

/**
 * Attachments of one opportunity for the party that uploads them (Decision D-148): one slot
 * per requested document, plus free attachments for the organizer. A file is checked by type
 * and size before it is sent, held in quarantine until scanned, and never shown by its public
 * address.
 */
export function DocumentManager({ opportunityId, kind, requirements, documents, editable, onChanged, limits }: Props) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mine = documents.filter((d) => d.kind === kind);
  const other = mine.filter((d) => !d.requirementKey || !requirements.some((r) => r.key === d.requirementKey));

  async function upload(file: File, requirementKey: string | null) {
    setError(null);
    setNotice(null);
    const contentType = uploadContentType(file.name);
    if (!contentType) {
      setNotice(t("market:errors.DOCUMENT_TYPE_NOT_ALLOWED"));
      return;
    }
    // The same byte limits the service enforces; the service still decides.
    if (limits?.maxFileBytes && file.size > limits.maxFileBytes) {
      setNotice(t("market:documents.fileTooLarge", { size: formatBytes(limits.maxFileBytes, locale) }));
      return;
    }
    const used = mine.reduce((sum, d) => sum + (d.sizeBytes ?? 0), 0);
    if (limits?.maxTotalBytes && used + file.size > limits.maxTotalBytes) {
      setNotice(t("market:documents.totalTooLarge", { size: formatBytes(limits.maxTotalBytes, locale) }));
      return;
    }
    try {
      await marketApi.uploadDocument(opportunityId, kind, file, contentType, requirementKey);
      onChanged();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className={styles.stack}>
      {error ? <Alert tone="error"><ErrorText error={error} /></Alert> : null}
      {notice ? <Alert tone="error">{notice}</Alert> : null}
      {editable ? (
        <p className={styles.note}>
          {limits?.maxFileBytes && limits.maxTotalBytes
            ? t("market:documents.limitsPublished", { file: formatBytes(limits.maxFileBytes, locale), total: formatBytes(limits.maxTotalBytes, locale) })
            : t("market:documents.types")}
        </p>
      ) : null}
      {mine.some((d) => d.scanStatus === "pending" || d.scanStatus === "failed") ? (
        <Alert tone="info">
          {t("market:documents.scanning")}{" "}
          <button type="button" className={styles.textButton} onClick={onChanged}>{t("market:documents.refresh")}</button>
        </Alert>
      ) : null}
      {requirements.map((requirement) => {
        const attached = mine.filter((d) => d.requirementKey === requirement.key);
        const helpText = locale === "fa" ? requirement.helpFa : requirement.helpEn;
        return (
          <section key={requirement.key} className={styles.documentSlot} aria-labelledby={`doc-${kind}-${requirement.key}`}>
            <header className={styles.reviewHeader}>
              <h4 id={`doc-${kind}-${requirement.key}`}>
                {labelOf(requirement, locale)} <span className={styles.fieldTag}>{t(requirement.required ? "market:required" : "market:optional")}</span>
              </h4>
              {editable ? <UploadControl id={`upload-${kind}-${requirement.key}`} label={labelOf(requirement, locale)} onFile={(file) => upload(file, requirement.key)} /> : null}
            </header>
            {helpText ? <p className={styles.note}>{helpText}</p> : null}
            {attached.length === 0 ? (
              <p className={requirement.required ? styles.reviewMissing : styles.note}>{t("market:documents.none")}</p>
            ) : (
              <ul className={styles.documentList}>
                {attached.map((item) => <DocumentRow key={item.documentId} item={item} editable={editable && !item.inherited} showReview={kind === "opportunity"} onChanged={onChanged} />)}
              </ul>
            )}
          </section>
        );
      })}
      {kind === "opportunity" ? (
        <section className={styles.documentSlot} aria-labelledby="doc-other">
          <header className={styles.reviewHeader}>
            <h4 id="doc-other">{t("market:documents.other")} <span className={styles.fieldTag}>{t("market:optional")}</span></h4>
            {editable ? <UploadControl id="upload-other" label={t("market:documents.other")} onFile={(file) => upload(file, null)} /> : null}
          </header>
          {other.length === 0 ? <p className={styles.note}>{t("market:documents.none")}</p> : (
            <ul className={styles.documentList}>
              {other.map((item) => <DocumentRow key={item.documentId} item={item} editable={editable && !item.inherited} showReview onChanged={onChanged} />)}
            </ul>
          )}
        </section>
      ) : null}
      {kind === "offer" ? <p className={styles.note}>{t("market:documents.private")}</p>
        : editable ? <p className={styles.note}>{t("market:documents.anonymity")}</p> : null}
    </div>
  );
}
