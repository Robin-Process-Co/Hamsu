import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { marketApi } from "@/lib/market/api";
import { attributeProblems, formatBytes, formatDay, labelOf, productName, specificationText } from "@/lib/market/catalog";
import type { DocumentLimits, MarketDocument, Opportunity, ParticipantCompliance, SpecificationAttribute } from "@/lib/market/types";
import { useLoad } from "@/lib/market/useLoad";
import { DocumentManager, DownloadButton } from "./DocumentManager";
import { ErrorBlock, ErrorText, FoldSection, LoadingBlock, Term } from "./MarketParts";
import { SpecificationFields } from "./SpecificationFields";
import styles from "./market.module.css";

/**
 * Technical specifications as a table a buyer can compare line by line: attribute, value and
 * unit. An attribute that was not filled in is left out rather than shown empty.
 */
export function SpecificationTable({ attributes, caption }: { attributes: SpecificationAttribute[]; caption: string }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const rows = attributes
    .map((a) => ({ a, text: specificationText(a, locale, t("market:yes"), t("market:no"), t("market:spec.to")) }))
    .filter((row) => row.text !== "");
  if (rows.length === 0) return <p className={styles.note}>{t("market:spec.none")}</p>;
  return (
    <div className={styles.tableWrap} role="region" aria-label={caption} tabIndex={0}>
      <table className={`${styles.table} ${styles.specTable}`}>
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t("market:spec.attribute")}</th>
            <th scope="col">{t("market:spec.value")}</th>
            <th scope="col">{t("market:spec.unit")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ a, text }) => (
            <tr key={a.key}>
              <th scope="row">
                {labelOf(a, locale)}
                {a.visibility === "organizer_and_admin" ? <span className={`${styles.badge} ${styles.tone_warning}`}>{t("market:spec.confidential")}</span> : null}
              </th>
              <td><bdi>{text}</bdi></td>
              <td>{a.unitLabel ? <span className="ltr-isolate">{a.unitLabel}</span> : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Product identity of an opportunity from its bound specification. */
export function ProductTerms({ item }: { item: Opportunity }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const spec = item.specification;
  if (!spec) return null;
  const path = [...spec.category.path, spec.category].map((p) => labelOf(p, locale)).join(" › ");
  return (
    <dl className={styles.terms}>
      <Term label={t("market:fields.categoryId")}>{path}</Term>
      {spec.product ? <Term label={t("market:fields.productId")}><bdi>{productName(spec.product, locale)}</bdi></Term> : null}
      {spec.packaging ? <Term label={t("market:fields.packagingCode")}>{labelOf(spec.packaging, locale)}</Term> : null}
      {item.standardReference ? <Term label={t("market:fields.standardReference")}><bdi>{item.standardReference}</bdi></Term> : null}
      {item.producer ? <Term label={`${t("market:fields.producer")} (${t(item.deliveryDetailsDisclosed ? "market:spec.disclosed" : "market:spec.confidential")})`}><bdi>{item.producer}</bdi></Term> : null}
    </dl>
  );
}

/** True when the opportunity states at least one delivery or commercial term. */
export function hasDeliveryTerms(item: Opportunity): boolean {
  return Boolean(
    item.deliveryScope || item.deliveryCountry || item.deliveryProvince || item.deliveryCity || item.deliveryLocation ||
    item.deliveryStart || item.deliveryEnd || item.partialDeliveryAllowed !== null && item.partialDeliveryAllowed !== undefined ||
    item.inspectionRequirements || item.qualityCertificates || item.goodsPaymentTerms,
  );
}

/** Informational delivery and commercial terms (Decision D-147). They restrict no offer. */
export function DeliveryTerms({ item }: { item: Opportunity }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const place = [item.deliveryCountry, item.deliveryProvince, item.deliveryCity].filter(Boolean).join(locale === "fa" ? "، " : ", ");
  const window = item.deliveryStart || item.deliveryEnd
    ? `${formatDay(item.deliveryStart, locale) || "…"} ${t("market:spec.to")} ${formatDay(item.deliveryEnd, locale) || "…"}`
    : "";
  const longTerms = (["inspectionRequirements", "qualityCertificates", "goodsPaymentTerms"] as const).filter((field) => item[field]);
  return (
    <>
      <dl className={styles.terms}>
        {item.deliveryScope ? <Term label={t("market:fields.deliveryScope")}>{t(`market:delivery.scope.${item.deliveryScope}`)}</Term> : null}
        {item.specification?.deliveryBasis ? <Term label={t("market:fields.deliveryBasisCode")}>{labelOf(item.specification.deliveryBasis, locale)}</Term> : null}
        {place ? <Term label={t("market:delivery.place")}><bdi>{place}</bdi></Term> : null}
        {item.deliveryLocation ? <Term label={`${t("market:fields.deliveryLocation")} (${t(item.deliveryDetailsDisclosed ? "market:spec.disclosed" : "market:spec.confidential")})`}><bdi>{item.deliveryLocation}</bdi></Term> : null}
        {window ? <Term label={t("market:delivery.window")}><bdi>{window}</bdi></Term> : null}
        {item.partialDeliveryAllowed !== null && item.partialDeliveryAllowed !== undefined ? (
          <Term label={t("market:fields.partialDeliveryAllowed")}>{t(item.partialDeliveryAllowed ? "market:delivery.partialYes" : "market:delivery.partialNo")}</Term>
        ) : null}
      </dl>
      {longTerms.length > 0 ? (
        <FoldSection label={t("market:delivery.more")} hint={longTerms.map((field) => t(`market:fields.${field}`)).join(t("market:listSeparator"))}>
          {longTerms.map((field) => (
            <div key={field} className={styles.longTerm}>
              <h3>{t(`market:fields.${field}`)}</h3>
              <p><bdi>{item[field]}</bdi></p>
            </div>
          ))}
        </FoldSection>
      ) : null}
      <p className={styles.note}>{t("market:delivery.informational")}</p>
    </>
  );
}

/** Approved organizer documents as a participant sees them: a neutral name, type, size and a download. */
export function PublishedDocuments({ documents }: { documents: MarketDocument[] }) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const items = documents.filter((d) => d.kind === "opportunity");
  if (items.length === 0) return <p className={styles.note}>{t("market:documents.nonePublished")}</p>;
  return (
    <ul className={styles.documentList}>
      {items.map((item, index) => (
        <li key={item.documentId} className={styles.documentRow}>
          <div className={styles.documentName}>
            <bdi>{item.title || t("market:documents.numbered", { n: index + 1 })}</bdi>
            <small>{item.contentType === "application/pdf" ? "PDF" : t("market:documents.image")} · {formatBytes(item.sizeBytes, locale)}</small>
          </div>
          <div className={styles.documentActions}><DownloadButton document={item} /></div>
        </li>
      ))}
    </ul>
  );
}

/**
 * What an opportunity asks of each participant before an offer (Decisions D-146, D-148):
 * declarations against the participant requirements and the requested documents. An offer is
 * accepted only while this is complete; the evidence is visible to this participant and to
 * authorized Admin users only.
 */
export function ParticipantRequirements({ opportunityId, open, onMissing }: {
  opportunityId: string;
  open: boolean;
  /** Told whether something required is still missing, so the tab that holds this can say so. */
  onMissing: (missing: boolean) => void;
}) {
  const { t } = useTranslation("market");
  const compliance = useLoad<ParticipantCompliance>(() => marketApi.getCompliance(opportunityId), [opportunityId]);
  const documents = useLoad<{ items: MarketDocument[]; limits?: DocumentLimits }>(() => marketApi.listDocuments(opportunityId), [opportunityId]);
  const [edits, setEdits] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});

  const data = compliance.data;
  const missing = Boolean(open && data?.required && !data.complete);
  useEffect(() => onMissing(missing), [missing, onMissing]);

  if (!data && compliance.error) return <ErrorBlock error={compliance.error} onRetry={() => void compliance.reload()} />;
  if (!data) return <LoadingBlock label={t("market:loading")} />;
  if (data.requirements.length === 0 && data.documentRequirements.length === 0) return null;
  const values = edits ?? data.declared;
  const requirements = data.requirements.map((r) => ({ ...r, applicability: "participant_requirement" as const }));

  async function save() {
    const checked = attributeProblems(requirements, values, false);
    setProblems(checked.problems);
    if (Object.keys(checked.problems).length > 0) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await marketApi.saveCompliance(opportunityId, checked.values);
      setEdits(null);
      setSaved(true);
      await compliance.reload();
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  }

  return (
    <div className={styles.stack}>
      {data.required ? (
        <Alert tone={data.complete ? "success" : "warning"}>
          {t(data.complete ? "market:compliance.complete" : "market:compliance.incomplete")}
        </Alert>
      ) : (
        <p className={styles.note}>{t("market:compliance.optional")}</p>
      )}
      {error ? <Alert tone="error"><ErrorText error={error} /></Alert> : null}
      {requirements.length > 0 ? (
        open ? (
          <>
            <SpecificationFields
              idPrefix="declare"
              attributes={requirements}
              values={values}
              problems={problems}
              onChange={(key, value) => {
                setSaved(false);
                setEdits({ ...values, [key]: value });
              }}
            />
            <div className={styles.actions}>
              <Button loading={busy} disabled={edits === null} onClick={() => void save()}>{t("market:compliance.save")}</Button>
              <span className={styles.saveState} role="status">{saved ? t("market:compliance.saved") : ""}</span>
            </div>
          </>
        ) : (
          <SpecificationTable attributes={requirements.map((r) => ({ ...r, value: data.declared[r.key] }))} caption={t("market:compliance.title")} />
        )
      ) : null}
      {data.documentRequirements.length > 0 ? (
        <DocumentManager limits={documents.data?.limits}
          opportunityId={opportunityId}
          kind="offer"
          requirements={data.documentRequirements}
          documents={documents.data?.items ?? []}
          editable={open}
          onChanged={() => {
            void documents.reload();
            void compliance.reload();
          }}
        />
      ) : null}
    </div>
  );
}
