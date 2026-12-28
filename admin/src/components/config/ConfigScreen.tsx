import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { tabIds } from "../../lib/admin-tabs";
import {
  CONFIG_TEXT, configDate, configErrorText, configNumber, dayProblem, displayValue, editorText, editorTiers, editorValue, editorWeek, unitLabel,
  type ConfigLang, type ConfigTextKey,
} from "../../lib/config-i18n";
import {
  WEEKDAYS, type ConfigAuditEntry, type ConfigDraft, type ConfigDraftStatus, type ConfigEditorDay, type ConfigEvidence, type ConfigOverview,
  type ConfigSetting, type ConfigTier, type ConfigVersionDetail, type ConfigVersionHead, type Weekday,
} from "../../lib/config-types";
import { configFetch, configOutcomeUnknown, useConfigLoad } from "../../lib/use-config-admin";
import { usePageTab } from "../../lib/use-page-tab";
import collection from "../marketplace/marketplace.module.css";
import { Button } from "../ui/Button";
import { SelectInput, TextArea, TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { Tabs } from "../ui/Tabs";
import styles from "./config.module.css";

const TAB_IDS = ["settings", "drafts", "versions", "audit", "sync"] as const;
type TabId = (typeof TAB_IDS)[number];
const TAB_BASE = "config";
const CATEGORIES = ["publishing", "competition", "allocation", "fees", "documents", "retention"] as const;

type Ctx = {
  lang: ConfigLang;
  t: (key: ConfigTextKey) => string;
  /** Looks up a label whose key is built from data (a unit, a service, an action). */
  label: (key: string, fallback: string) => string;
  overview: ConfigOverview;
  settings: Map<string, ConfigSetting>;
  published: Map<string, unknown>;
  can: (permission: "config:manage" | "config:approve" | "config:publish") => boolean;
  name: (id: string | null | undefined, extra?: Record<string, string>) => string;
  settingName: (key: string) => string;
  show: (key: string, value: unknown) => string;
};

const STATUS_TEXT: Record<ConfigDraftStatus, ConfigTextKey> = {
  draft: "statusDraft", pending_approval: "statusPending", approved: "statusApproved", rejected: "statusRejected",
  published: "statusPublished", superseded: "statusSuperseded", withdrawn: "statusWithdrawn",
};
const STATUS_TONE: Record<ConfigDraftStatus, string> = {
  draft: "", pending_approval: collection.tagWarn, approved: collection.tagOk, rejected: collection.tagBad,
  published: collection.tagOk, superseded: "", withdrawn: "",
};

function Tag(props: { tone?: string; children: ReactNode }) {
  return <span className={`${collection.tag} ${props.tone ?? ""}`}>{props.children}</span>;
}

function Diff(props: { ctx: Ctx; settingKey: string; previous: unknown; value: unknown }) {
  const { ctx } = props;
  const unset = props.previous === null || props.previous === undefined;
  return (
    <span className={styles.diff}>
      {unset ? <span className={styles.unset}>{ctx.t("notSet")}</span> : <s>{ctx.show(props.settingKey, props.previous)}</s>}
      <span className={styles.arrow} aria-hidden="true">→</span>
      <span className="visually-hidden">{ctx.t("to")}</span>
      <span className={styles.value}>{ctx.show(props.settingKey, props.value)}</span>
    </span>
  );
}

function SettingCell(props: { ctx: Ctx; settingKey: string }) {
  return (
    <>
      {props.ctx.settingName(props.settingKey)}
      <span className={styles.key}>{props.settingKey}</span>
    </>
  );
}

type EditorTarget = { setting: ConfigSetting; draft?: ConfigDraft; preset?: unknown };

/** Creates or edits one draft: typed input, unit, documented value and the change it would make. */
/**
 * Tiers of the Tiered tariff (Decisions D-027, D-041, D-159): an upper volume bound in IRR
 * and a rate per tier; the last tier has no bound. Nothing is pre-filled: rates and bounds
 * are entered by the operator and checked by config-service.
 */
function TierEditor(props: { ctx: Ctx; text: string; error: string | null; onChange: (text: string) => void }) {
  const { ctx } = props;
  const tiers = editorTiers(props.text);
  const write = (next: ConfigTier[]) => props.onChange(JSON.stringify(next));
  const set = (index: number, patch: Partial<ConfigTier>) => write(tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)));
  return (
    <fieldset className={styles.tiers}>
      <legend>{ctx.t("tiersLegend")}</legend>
      <p className={styles.note}>{ctx.t("tierHint")}</p>
      {tiers.map((tier, index) => {
        const last = index === tiers.length - 1;
        const label = `${ctx.t("tierNo")} ${configNumber(ctx.lang, index + 1)}`;
        return (
          <div className={styles.tierRow} key={index} role="group" aria-label={label}>
            <span className={styles.tierNo}>{label}</span>
            {last ? (
              <span className={styles.tierOpen}>{ctx.t("tierOpen")}</span>
            ) : (
              <TextInput label={ctx.t("tierUpTo")} value={tier.upTo ?? ""} ltr inputMode="numeric" autoComplete="off" requirement="required" onChange={(event) => set(index, { upTo: event.target.value })} />
            )}
            <TextInput label={ctx.t("tierRate")} value={tier.percent} ltr inputMode="decimal" autoComplete="off" requirement="required" onChange={(event) => set(index, { percent: event.target.value })} />
            {!last && tiers.length > 2 ? (
              <Button variant="secondary" onClick={() => write(tiers.filter((_, i) => i !== index))}>{ctx.t("tierRemove")}</Button>
            ) : <span />}
          </div>
        );
      })}
      {props.error ? <p className={styles.tierError} role="alert">{props.error}</p> : null}
      {tiers.length < 20 ? (
        <div>
          <Button variant="secondary" onClick={() => write([...tiers.slice(0, -1), { upTo: "", percent: "" }, tiers[tiers.length - 1]])}>{ctx.t("tierAdd")}</Button>
        </div>
      ) : null}
    </fieldset>
  );
}

/**
 * One window per weekday of the platform time zone, or none (Decisions D-236, D-262, D-263).
 * Every day has to be decided: nothing is pre-filled, and a day is never closed by omission.
 */
function WeekEditor(props: { ctx: Ctx; text: string; error: string | null; onChange: (text: string) => void }) {
  const { ctx } = props;
  const week = editorWeek(props.text);
  const id = useId();
  // Once a save was refused, each wrong day stays marked until that day is corrected.
  const [marked, setMarked] = useState(false);
  if (props.error && !marked) setMarked(true);
  const zone = ctx.published.get("publishing.platform_timezone");
  const set = (day: Weekday, patch: Partial<ConfigEditorDay>) => props.onChange(JSON.stringify({ ...week, [day]: { ...week[day], ...patch } }));
  return (
    <fieldset className={styles.tiers}>
      <legend>{ctx.t("hoursLegend")}</legend>
      <p className={styles.note}>
        {ctx.t("hoursHint")}
        <br />
        {zone ? <>{ctx.t("hoursZone")} <bdi dir="ltr">{String(zone)}</bdi></> : ctx.t("hoursZoneMissing")}
      </p>
      {WEEKDAYS.map((name) => {
        const day = week[name];
        const label = ctx.t(`weekday_${name}`);
        const problem = marked ? dayProblem(day) : null;
        const problemId = problem ? `${id}-${name}` : undefined;
        const time = (field: "open" | "close", text: ConfigTextKey) => (
          <TextInput label={ctx.t(text)} value={day[field]} ltr autoComplete="off" maxLength={5} disabled={day.state !== "open"} aria-invalid={problem === "dayTimes" || undefined} aria-describedby={problem === "dayTimes" ? problemId : undefined} onChange={(event) => set(name, { [field]: event.target.value })} />
        );
        return (
          <div className={styles.dayRow} key={name} role="group" aria-label={label}>
            <span className={styles.tierNo}>{label}</span>
            <SelectInput label={ctx.t("dayState")} value={day.state} aria-invalid={problem === "dayUnset" || undefined} aria-describedby={problem === "dayUnset" ? problemId : undefined} onChange={(event) => set(name, { state: event.target.value as ConfigEditorDay["state"] })}>
              <option value="">{ctx.t("dayChoose")}</option>
              <option value="open">{ctx.t("dayOpen")}</option>
              <option value="closed">{ctx.t("dayClosed")}</option>
            </SelectInput>
            {time("open", "dayFrom")}
            {time("close", "dayUntil")}
            {problem ? <p id={problemId} className={`${styles.tierError} ${styles.dayError}`}>{ctx.t(problem)}</p> : null}
          </div>
        );
      })}
      {props.error ? <p className={styles.tierError} role="alert">{props.error}</p> : null}
    </fieldset>
  );
}

function Editor(props: { ctx: Ctx; target: EditorTarget; onSaved: (missing: string[]) => void; onStale: () => void; onCancel: () => void }) {
  const { ctx, target } = props;
  const { setting, draft } = target;
  const start = draft ? draft.value : target.preset;
  const [text, setTextValue] = useState(() => editorText(setting, start ?? null));
  const [note, setNote] = useState(draft?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A message about the previous value must not stay next to a corrected one.
  const setText = (next: string) => {
    setTextValue(next);
    setError(null);
  };
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    box.current?.focus();
    box.current?.scrollIntoView({ block: "nearest" });
  }, [setting.key, draft?.draftId]);

  const current = ctx.published.get(setting.key);
  const proposed = editorValue(setting, text);
  const unit = unitLabel(ctx.lang, setting);

  async function save() {
    if (proposed === null) {
      const code = setting.type === "integer" ? "NOT_AN_INTEGER" : setting.type === "decimal" ? "NOT_A_NUMBER" : setting.type === "tariff_schedule" ? "TIER_RATE_INVALID" : setting.type === "weekly_hours" ? "WEEKLY_HOURS_INVALID" : "TEXT_REQUIRED";
      setError(configErrorText(ctx.lang, code));
      return;
    }
    setBusy(true);
    setError(null);
    const result = draft
      ? await configFetch<{ missingDependencies?: Array<{ requires: string }> }>(`/drafts/${draft.draftId}/edit`, { body: { revision: draft.revision, value: proposed, note } })
      : await configFetch<{ missingDependencies?: Array<{ requires: string }> }>("/drafts", { body: { settingKey: setting.key, value: proposed, note } });
    setBusy(false);
    if (!result.ok) {
      setError(configErrorText(ctx.lang, result.code));
      // The editor keeps the old revision, so it cannot overwrite the other operator's change.
      if (result.code === "DRAFT_CHANGED") props.onStale();
      return;
    }
    props.onSaved([...new Set((result.data.missingDependencies ?? []).map((m) => m.requires))]);
  }

  const fieldLabel = unit ? `${ctx.t("value")} (${unit})` : ctx.t("value");
  return (
    <form
      ref={box}
      className={styles.editor}
      tabIndex={-1}
      aria-label={`${draft ? ctx.t("editorEdit") : ctx.t("editorNew")}: ${ctx.settingName(setting.key)}`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3>
        {draft ? ctx.t("editorEdit") : ctx.t("editorNew")} · {ctx.settingName(setting.key)}
        <span className={styles.key}>{setting.key}</span>
      </h3>
      {draft?.status === "approved" ? <StatusBanner tone="warning">{ctx.t("editVoids")}</StatusBanner> : null}
      <div className={setting.type === "tariff_schedule" || setting.type === "weekly_hours" ? `${styles.editorGrid} ${styles.editorWide}` : styles.editorGrid}>
        <div className={collection.stack}>
          {setting.type === "tariff_schedule" ? (
            <TierEditor ctx={ctx} text={text} error={error} onChange={setText} />
          ) : setting.type === "weekly_hours" ? (
            <WeekEditor ctx={ctx} text={text} error={error} onChange={setText} />
          ) : setting.type === "enum" ? (
            <SelectInput label={fieldLabel} value={text} error={error} requirement="required" onChange={(event) => setText(event.target.value)}>
              <option value="" />
              {(setting.allowed ?? []).map((option) => (
                <option key={option} value={option}>{ctx.label(`enum_${option}`, option)}</option>
              ))}
            </SelectInput>
          ) : (
            <TextInput
              label={fieldLabel}
              value={text}
              error={error}
              requirement="required"
              ltr
              inputMode={setting.type === "integer" || setting.type === "decimal" ? "decimal" : undefined}
              autoComplete="off"
              hint={setting.type === "string_list" ? ctx.t("listHint") : undefined}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          {setting.documented ? (
            <p className={styles.note}>
              {ctx.t("documented")}: <strong>{ctx.show(setting.key, setting.documented.value)}</strong>{" "}
              <bdi dir="ltr">({setting.documented.source})</bdi>
              <br />
              <button type="button" className={styles.linkButton} onClick={() => setText(editorText(setting, setting.documented?.value))}>
                {ctx.t("useDocumented")}
              </button>
            </p>
          ) : null}
        </div>
        <div className={collection.stack}>
          <TextArea label={ctx.t("note")} hint={ctx.t("noteHint")} requirement="optional" rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          <dl className={styles.compare} aria-label={ctx.t("comparison")}>
            <dt>{ctx.t("from")}</dt>
            <dd>{current === undefined ? <span className={styles.unset}>{ctx.t("notSet")}</span> : ctx.show(setting.key, current)}</dd>
            <dt>{ctx.t("to")}</dt>
            <dd>{proposed === null ? <span className={styles.unset}>{ctx.t("none")}</span> : ctx.show(setting.key, proposed)}</dd>
            {setting.requires?.length ? (
              <>
                <dt>{ctx.t("requires")}</dt>
                <dd>{setting.requires.map((key) => ctx.settingName(key)).join(ctx.lang === "fa" ? "، " : ", ")}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </div>
      <div className={collection.actions}>
        <Button type="submit" disabled={busy}>{draft ? ctx.t("saveChanges") : ctx.t("saveDraft")}</Button>
        <Button variant="secondary" disabled={busy} onClick={props.onCancel}>{ctx.t("cancel")}</Button>
      </div>
    </form>
  );
}

function SettingsTab(props: { ctx: Ctx; onEdit: (target: EditorTarget) => void; onOpenDrafts: () => void }) {
  const { ctx } = props;
  const openDrafts = new Map(ctx.overview.drafts.map((d) => [d.settingKey, d]));
  return (
    <div className={collection.stack}>
      {CATEGORIES.map((category) => {
        const rows = ctx.overview.settings.filter((s) => s.category === category);
        if (!rows.length) return null;
        const title = ctx.t(`category_${category}` as ConfigTextKey);
        return (
          <Panel key={category} title={title}>
            {category === "retention" ? <p className={styles.note}>{ctx.t("retentionNotice")}</p> : null}
            <div className={collection.tableWrap} role="region" aria-label={title} tabIndex={0}>
              <table className={`${collection.table} ${styles.compact} ${collection.cards}`} role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">{ctx.t("setting")}</th>
                    <th role="columnheader" scope="col">{ctx.t("publishedValue")}</th>
                    <th role="columnheader" scope="col">{ctx.t("state")}</th>
                    <th role="columnheader" scope="col">{ctx.t("usedBy")}</th>
                    <th role="columnheader" scope="col">{ctx.t("decision")}</th>
                    <th role="columnheader" scope="col">{ctx.t("action")}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map((setting) => {
                    const has = ctx.published.has(setting.key);
                    const draft = openDrafts.get(setting.key);
                    return (
                      <tr role="row" key={setting.key}>
                        <td role="cell" className={`${collection.cardTitle} ${collection.wrap}`}>
                          <SettingCell ctx={ctx} settingKey={setting.key} />
                        </td>
                        <td role="cell" data-label={ctx.t("publishedValue")}>
                          {has ? <span className={styles.value}>{ctx.show(setting.key, ctx.published.get(setting.key))}</span> : <span className={styles.unset}>{ctx.t("notSet")}</span>}
                        </td>
                        <td role="cell" data-label={ctx.t("state")}>
                          {setting.status === "open" ? (
                            <Tag tone={collection.tagWarn}>{ctx.t("stateOpen")}</Tag>
                          ) : has ? (
                            <Tag tone={collection.tagOk}>{ctx.t("statePublished")}</Tag>
                          ) : (
                            <Tag tone={collection.tagBad}>{ctx.t("stateNotPublished")}</Tag>
                          )}
                        </td>
                        <td role="cell" data-label={ctx.t("usedBy")}>
                          {setting.consumers.length ? setting.consumers.map((c) => ctx.label(`service_${c}`, c)).join(ctx.lang === "fa" ? "، " : ", ") : ctx.t("usedByNone")}
                        </td>
                        <td role="cell" data-label={ctx.t("decision")}>
                          {setting.decisions.length ? <bdi dir="ltr">{setting.decisions.join(", ")}</bdi> : <span className={styles.unset}>{ctx.t("noDecision")}</span>}
                        </td>
                        <td role="cell" data-label={ctx.t("action")} className={collection.wrap}>
                          {setting.status === "open" ? (
                            <span className={styles.note}>{ctx.t("stateOpenHint")}</span>
                          ) : draft ? (
                            <button type="button" className={styles.linkButton} onClick={props.onOpenDrafts}>
                              {ctx.t("hasDraft")} · {ctx.t(STATUS_TEXT[draft.status])}
                            </button>
                          ) : ctx.can("config:manage") ? (
                            <Button variant="secondary" onClick={() => props.onEdit({ setting })}>
                              {has ? ctx.t("propose") : ctx.t("proposeFirst")}
                            </Button>
                          ) : (
                            <span className={styles.note}>{ctx.t("needsManage")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        );
      })}
    </div>
  );
}

function DraftsTab(props: { ctx: Ctx; onEdit: (target: EditorTarget) => void; onChanged: (message: string) => void; onError: (code: string | null) => void }) {
  const { ctx } = props;
  const drafts = ctx.overview.drafts;
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const publishable = drafts.filter((d) => d.approvalValid);
  const chosen = publishable.filter((d) => selected.includes(d.draftId));

  async function act(draft: ConfigDraft, action: "submit" | "withdraw" | "approve" | "reject", justification?: string) {
    setBusy(true);
    const result = await configFetch(`/drafts/${draft.draftId}/${action}`, { body: { revision: draft.revision, justification } });
    setBusy(false);
    if (!result.ok) props.onError(result.code);
    else {
      setRejecting(null);
      setReason("");
      props.onChanged(ctx.t("doneOk"));
    }
  }

  async function publish() {
    setBusy(true);
    const result = await configFetch<{ versionNo: number }>("/publications", { body: { draftIds: chosen.map((d) => d.draftId) } });
    setBusy(false);
    setConfirming(false);
    if (!result.ok) props.onError(result.code);
    else {
      setSelected([]);
      props.onChanged(`${ctx.t("publishedOk")} ${ctx.t("version")} ${configNumber(ctx.lang, result.data.versionNo)}`);
    }
  }

  if (!drafts.length) return <Panel><p className={collection.muted}>{ctx.t("draftsEmpty")}</p></Panel>;

  return (
    <div className={collection.stack}>
      {confirming ? (
        <Panel title={ctx.t("publishTitle")}>
          <div className={collection.stack}>
            <p>{ctx.t("publishExplain")}</p>
            <p>
              {ctx.t("publishOn")} <strong>{configNumber(ctx.lang, ctx.overview.current.versionNo)}</strong>
            </p>
            <ul className={styles.changeList}>
              {chosen.map((d) => (
                <li key={d.draftId}>
                  <SettingCell ctx={ctx} settingKey={d.settingKey} />
                  <Diff ctx={ctx} settingKey={d.settingKey} previous={ctx.published.get(d.settingKey)} value={d.value} />
                </li>
              ))}
            </ul>
            <div className={collection.actions}>
              <Button disabled={busy} onClick={() => void publish()}>{ctx.t("publishConfirm")}</Button>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>{ctx.t("cancel")}</Button>
            </div>
          </div>
        </Panel>
      ) : null}
      <Panel>
        {ctx.can("config:publish") && publishable.length ? (
          <div className={styles.publishBar}>
            <span className={collection.muted}>{ctx.t("select")}: {configNumber(ctx.lang, chosen.length)} / {configNumber(ctx.lang, publishable.length)}</span>
            <Button disabled={busy || !chosen.length || confirming} onClick={() => setConfirming(true)}>{ctx.t("publishSelected")}</Button>
          </div>
        ) : null}
        <div className={collection.tableWrap} role="region" aria-label={ctx.t("tabDrafts")} tabIndex={0}>
          <table className={`${collection.table} ${styles.compact} ${collection.cards}`} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">{ctx.t("setting")}</th>
                <th role="columnheader" scope="col">{ctx.t("change")}</th>
                <th role="columnheader" scope="col">{ctx.t("state")}</th>
                <th role="columnheader" scope="col">{ctx.t("author")}</th>
                <th role="columnheader" scope="col">{ctx.t("reviewer")}</th>
                <th role="columnheader" scope="col">{ctx.t("action")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {drafts.map((draft) => {
                const setting = ctx.settings.get(draft.settingKey);
                const mine = draft.authorIds.includes(ctx.overview.me.id);
                const stale = draft.decision !== null && draft.decision.draftRevision !== draft.revision;
                return (
                  <tr role="row" key={draft.draftId}>
                    <td role="cell" className={`${collection.cardTitle} ${collection.wrap}`}>
                      <SettingCell ctx={ctx} settingKey={draft.settingKey} />
                    </td>
                    <td role="cell" data-label={ctx.t("change")} className={collection.wrap}>
                      <Diff ctx={ctx} settingKey={draft.settingKey} previous={ctx.published.get(draft.settingKey)} value={draft.value} />
                      {draft.note ? <p className={styles.note}>{draft.note}</p> : null}
                    </td>
                    <td role="cell" data-label={ctx.t("state")}>
                      <Tag tone={STATUS_TONE[draft.status]}>{ctx.t(STATUS_TEXT[draft.status])}</Tag>
                    </td>
                    <td role="cell" data-label={ctx.t("author")}>
                      {draft.authorIds.map((id) => ctx.name(id)).join(ctx.lang === "fa" ? "، " : ", ")}
                      <br />
                      <small className={collection.muted}>{configDate(ctx.lang, draft.updatedAt)}</small>
                    </td>
                    <td role="cell" data-label={ctx.t("reviewer")} className={collection.wrap}>
                      {draft.decision && !stale ? (
                        <>
                          {ctx.name(draft.decision.approverId)}
                          <br />
                          <small className={collection.muted}>{configDate(ctx.lang, draft.decision.decidedAt)}</small>
                          {draft.decision.justification ? <p className={styles.note}>{draft.decision.justification}</p> : null}
                        </>
                      ) : stale ? (
                        <span className={styles.note}>{ctx.t("approvalStale")}</span>
                      ) : (
                        <span className={styles.unset}>{ctx.t("none")}</span>
                      )}
                    </td>
                    <td role="cell" data-label={ctx.t("action")} className={collection.wrap}>
                      <div className={styles.rowActions}>
                        {ctx.can("config:publish") && draft.approvalValid ? (
                          <label className={collection.check}>
                            <input
                              type="checkbox"
                              checked={selected.includes(draft.draftId)}
                              disabled={busy || confirming}
                              onChange={(event) => setSelected((list) => (event.target.checked ? [...list, draft.draftId] : list.filter((id) => id !== draft.draftId)))}
                            />
                            <span>{ctx.t("select")}</span>
                          </label>
                        ) : null}
                        {ctx.can("config:approve") && draft.status === "pending_approval" ? (
                          mine ? (
                            <span className={styles.note}>{ctx.t("selfApproval")}</span>
                          ) : (
                            <>
                              <Button disabled={busy} onClick={() => void act(draft, "approve")}>{ctx.t("approve")}</Button>
                              <Button variant="danger" disabled={busy} onClick={() => { setRejecting(draft.draftId); setReason(""); setReasonError(null); }}>{ctx.t("reject")}</Button>
                            </>
                          )
                        ) : null}
                        {ctx.can("config:manage") ? (
                          <>
                            {draft.status === "draft" ? <Button disabled={busy} onClick={() => void act(draft, "submit")}>{ctx.t("submit")}</Button> : null}
                            {setting ? <Button variant="secondary" disabled={busy} onClick={() => props.onEdit({ setting, draft })}>{ctx.t("edit")}</Button> : null}
                            <Button variant="ghost" disabled={busy} onClick={() => void act(draft, "withdraw")}>{ctx.t("withdraw")}</Button>
                          </>
                        ) : null}
                      </div>
                      {rejecting === draft.draftId ? (
                        <form
                          className={collection.stack}
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (!reason.trim()) setReasonError(configErrorText(ctx.lang, "JUSTIFICATION_REQUIRED"));
                            else void act(draft, "reject", reason);
                          }}
                        >
                          <TextArea label={ctx.t("rejectReason")} requirement="required" rows={2} maxLength={500} value={reason} error={reasonError} autoFocus onChange={(event) => setReason(event.target.value)} />
                          <div className={styles.rowActions}>
                            <Button type="submit" variant="danger" disabled={busy}>{ctx.t("rejectConfirm")}</Button>
                            <Button variant="secondary" disabled={busy} onClick={() => setRejecting(null)}>{ctx.t("cancel")}</Button>
                          </div>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/** The original author first, then every later editor (Decision D-160). */
function Contributors(props: { ctx: Ctx; evidence: ConfigEvidence | undefined; actors: Record<string, string> }) {
  const { ctx, evidence } = props;
  if (!evidence) return <span className={styles.unset}>{ctx.t("none")}</span>;
  const editors = (evidence.contributorIds ?? []).filter((id) => id !== evidence.authorId);
  return (
    <>
      {ctx.name(evidence.authorId, props.actors)}
      {editors.length ? (
        <small className={collection.muted}>
          <br />{ctx.t("editors")}: {editors.map((id) => ctx.name(id, props.actors)).join("، ")}
        </small>
      ) : null}
    </>
  );
}

/** Every recorded action behind a version: who, when, on which revision, from which value to which. */
function EvidenceHistory(props: { ctx: Ctx; evidence: ConfigEvidence[]; actors: Record<string, string> }) {
  const { ctx } = props;
  const rows = props.evidence.flatMap((e) => (e.history ?? []).map((h) => ({ ...h, settingKey: e.settingKey })));
  if (!rows.length) return <p className={collection.muted}>{ctx.t("historyNone")}</p>;
  return (
    <div className={collection.tableWrap} role="region" aria-label={ctx.t("history")} tabIndex={0}>
      <table className={`${collection.table} ${styles.compact} ${collection.cards}`} role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">{ctx.t("time")}</th>
            <th role="columnheader" scope="col">{ctx.t("setting")}</th>
            <th role="columnheader" scope="col">{ctx.t("action")}</th>
            <th role="columnheader" scope="col">{ctx.t("operator")}</th>
            <th role="columnheader" scope="col">{ctx.t("revision")}</th>
            <th role="columnheader" scope="col">{ctx.t("change")}</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row, index) => (
            <tr role="row" key={`${row.settingKey}-${index}`}>
              <td role="cell" className={collection.cardTitle}>{configDate(ctx.lang, row.at, true)}</td>
              <td role="cell" data-label={ctx.t("setting")} className={collection.wrap}>{ctx.settingName(row.settingKey)}</td>
              <td role="cell" data-label={ctx.t("action")}>{ctx.label(`event_${row.action}`, row.action)}</td>
              <td role="cell" data-label={ctx.t("operator")}>{ctx.name(row.actorId, props.actors)}</td>
              <td role="cell" data-label={ctx.t("revision")}>{configNumber(ctx.lang, row.revision)}</td>
              <td role="cell" data-label={ctx.t("change")} className={collection.wrap}>
                {row.action === "create" || row.action === "edit"
                  ? <Diff ctx={ctx} settingKey={row.settingKey} previous={row.previous ?? null} value={row.value} />
                  : row.value !== undefined ? ctx.show(row.settingKey, row.value) : <span className={styles.unset}>{ctx.t("none")}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VersionDetail(props: { ctx: Ctx; head: ConfigVersionHead; onRestore: (target: EditorTarget) => void }) {
  const { ctx, head } = props;
  const { data, loading, error } = useConfigLoad<{ version: ConfigVersionDetail; actors: Record<string, string> }>(`/versions/${head.versionNo}`);
  if (loading) return <p className={collection.muted}>{ctx.t("loading")}</p>;
  if (error || !data) return <StatusBanner tone="error">{configErrorText(ctx.lang, error?.code ?? null)}</StatusBanner>;
  const evidence = new Map(data.version.approvalEvidence.map((e) => [e.settingKey, e]));
  const openKeys = new Set(ctx.overview.drafts.map((d) => d.settingKey));
  return (
    <div className={collection.stack}>
      <div className={collection.tableWrap} role="region" aria-label={`${ctx.t("changes")} ${configNumber(ctx.lang, head.versionNo)}`} tabIndex={0}>
        <table className={`${collection.table} ${styles.compact} ${collection.cards}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{ctx.t("setting")}</th>
              <th role="columnheader" scope="col">{ctx.t("change")}</th>
              <th role="columnheader" scope="col">{ctx.t("author")}</th>
              <th role="columnheader" scope="col">{ctx.t("approver")}</th>
              <th role="columnheader" scope="col">{ctx.t("action")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {data.version.changedKeys.map((change) => {
              const setting = ctx.settings.get(change.settingKey);
              const differs = JSON.stringify(ctx.published.get(change.settingKey)) !== JSON.stringify(change.value);
              return (
                <tr role="row" key={change.settingKey}>
                  <td role="cell" className={`${collection.cardTitle} ${collection.wrap}`}><SettingCell ctx={ctx} settingKey={change.settingKey} /></td>
                  <td role="cell" data-label={ctx.t("change")} className={collection.wrap}>
                    <Diff ctx={ctx} settingKey={change.settingKey} previous={change.previous} value={change.value} />
                  </td>
                  <td role="cell" data-label={ctx.t("author")} className={collection.wrap}><Contributors ctx={ctx} evidence={evidence.get(change.settingKey)} actors={data.actors} /></td>
                  <td role="cell" data-label={ctx.t("approver")} className={collection.wrap}>
                    {ctx.name(evidence.get(change.settingKey)?.approverId, data.actors)}
                    {evidence.get(change.settingKey)?.draftRevision ? (
                      <small className={collection.muted}>
                        <br />{ctx.t("approvedRevision")}: {configNumber(ctx.lang, evidence.get(change.settingKey)!.draftRevision!)}
                        {evidence.get(change.settingKey)?.approvedAt ? <> · {configDate(ctx.lang, evidence.get(change.settingKey)!.approvedAt)}</> : null}
                      </small>
                    ) : null}
                  </td>
                  <td role="cell" data-label={ctx.t("action")} className={collection.wrap}>
                    {setting && setting.status === "approved" && differs && !openKeys.has(change.settingKey) && ctx.can("config:manage") ? (
                      <Button variant="secondary" onClick={() => props.onRestore({ setting, preset: change.value })}>{ctx.t("restore")}</Button>
                    ) : (
                      <span className={styles.unset}>{ctx.t("none")}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details className={collection.disclosure}>
        <summary>{ctx.t("history")}</summary>
        <EvidenceHistory ctx={ctx} evidence={data.version.approvalEvidence} actors={data.actors} />
      </details>
      <details className={collection.disclosure}>
        <summary>{ctx.t("allValues")} <small>{configNumber(ctx.lang, data.version.entries.length)}</small></summary>
        <div className={collection.disclosureBody}>
          <dl className={collection.terms}>
            {data.version.entries.map((entry) => (
              <div key={entry.settingKey}>
                <dt>{ctx.settingName(entry.settingKey)}</dt>
                <dd>{ctx.show(entry.settingKey, entry.value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </details>
    </div>
  );
}

function VersionsTab(props: { ctx: Ctx; onRestore: (target: EditorTarget) => void }) {
  const { ctx } = props;
  const { data, loading, error, reload } = useConfigLoad<{ items: ConfigVersionHead[]; actors: Record<string, string> }>("/versions");
  const [open, setOpen] = useState<number | null>(null);
  if (loading) return <Panel><p className={collection.muted}>{ctx.t("loading")}</p></Panel>;
  if (error || !data) return <LoadError ctx={ctx} code={error?.code ?? null} onRetry={reload} />;
  if (!data.items.length) return <Panel><p className={collection.muted}>{ctx.t("versionsEmpty")}</p></Panel>;
  return (
    <Panel>
      <p className={collection.muted}>{ctx.t("immutable")} {ctx.t("restoreHint")}</p>
      {data.items.map((head) => (
        <details key={head.versionNo} className={collection.disclosure} open={open === head.versionNo} onToggle={(event) => {
          const isOpen = (event.currentTarget as HTMLDetailsElement).open;
          setOpen((now) => (isOpen ? head.versionNo : now === head.versionNo ? null : now));
        }}>
          <summary>
            <span>{ctx.t("version")} {configNumber(ctx.lang, head.versionNo)}</span>
            {head.isCurrent ? <Tag tone={collection.tagOk}>{ctx.t("current")}</Tag> : null}
            <small>{configDate(ctx.lang, head.publishedAt)} · {ctx.name(head.publishedBy, data.actors)} · {ctx.t("changes")}: {configNumber(ctx.lang, head.changedKeys.length)}</small>
          </summary>
          <div className={collection.disclosureBody}>
            {open === head.versionNo ? <VersionDetail ctx={ctx} head={head} onRestore={props.onRestore} /> : null}
          </div>
        </details>
      ))}
    </Panel>
  );
}

function AuditTab(props: { ctx: Ctx }) {
  const { ctx } = props;
  const { data, loading, error, reload } = useConfigLoad<{ entries: ConfigAuditEntry[]; actors: Record<string, string> }>("/audit");
  if (loading) return <Panel><p className={collection.muted}>{ctx.t("loading")}</p></Panel>;
  if (error || !data) return <LoadError ctx={ctx} code={error?.code ?? null} onRetry={reload} />;
  if (!data.entries.length) return <Panel><p className={collection.muted}>{ctx.t("auditEmpty")}</p></Panel>;
  const resultText = (status: string) => (status === "success" ? ctx.t("resultSuccess") : status === "denied" ? ctx.t("resultDenied") : ctx.t("resultFailure"));
  const tone = (status: string) => (status === "success" ? collection.tagOk : status === "denied" ? collection.tagBad : collection.tagWarn);
  return (
    <Panel>
      <div className={collection.tableWrap} role="region" aria-label={ctx.t("tabAudit")} tabIndex={0}>
        <table className={`${collection.table} ${styles.compact} ${collection.cards}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{ctx.t("time")}</th>
              <th role="columnheader" scope="col">{ctx.t("operator")}</th>
              <th role="columnheader" scope="col">{ctx.t("action")}</th>
              <th role="columnheader" scope="col">{ctx.t("result")}</th>
              <th role="columnheader" scope="col">{ctx.t("detail")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {data.entries.map((entry, index) => {
              const detail = entry.detail ?? {};
              const base = entry.action.replace(/\.denied$/, "");
              const settingKey = typeof detail.settingKey === "string" ? detail.settingKey : null;
              const changes = Array.isArray(detail.changes) ? (detail.changes as Array<{ settingKey: string; value: unknown }>) : [];
              return (
                <tr role="row" key={`${entry.at}-${index}`}>
                  <td role="cell" className={collection.cardTitle}>{configDate(ctx.lang, entry.at, true)}</td>
                  <td role="cell" data-label={ctx.t("operator")}>{ctx.name(entry.actorId, data.actors)}</td>
                  <td role="cell" data-label={ctx.t("action")}>
                    {ctx.label(`act_${base}`, base)}
                    {entry.action.endsWith(".denied") ? ` · ${ctx.t("denied")}` : ""}
                  </td>
                  <td role="cell" data-label={ctx.t("result")}><Tag tone={tone(entry.status)}>{resultText(entry.status)}</Tag></td>
                  <td role="cell" data-label={ctx.t("detail")} className={collection.wrap}>
                    {settingKey ? (
                      <>
                        {ctx.settingName(settingKey)}
                        {detail.value !== undefined ? <>: <span className={styles.value}>{ctx.show(settingKey, detail.value)}</span></> : null}
                      </>
                    ) : null}
                    {changes.map((c) => (
                      <div key={c.settingKey}>{ctx.settingName(c.settingKey)}: <span className={styles.value}>{ctx.show(c.settingKey, c.value)}</span></div>
                    ))}
                    {typeof detail.versionNo === "number" ? <div>{ctx.t("version")} {configNumber(ctx.lang, detail.versionNo)}</div> : null}
                    {typeof detail.justification === "string" ? <p className={styles.note}>{detail.justification}</p> : null}
                    {typeof detail.reason === "string" ? <p className={styles.note}>{ctx.t("reason")}: <bdi dir="ltr">{detail.reason}</bdi></p> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function SyncTab(props: { ctx: Ctx }) {
  const { ctx } = props;
  const currentNo = ctx.overview.current.versionNo;
  return (
    <Panel>
      <p className={collection.muted}>{ctx.t("syncExplain")}</p>
      <div className={collection.tableWrap} role="region" aria-label={ctx.t("tabSync")} tabIndex={0}>
        <table className={`${collection.table} ${styles.compact} ${collection.cards}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{ctx.t("service")}</th>
              <th role="columnheader" scope="col">{ctx.t("appliedVersion")}</th>
              <th role="columnheader" scope="col">{ctx.t("currentVersion")}</th>
              <th role="columnheader" scope="col">{ctx.t("reportedAt")}</th>
              <th role="columnheader" scope="col">{ctx.t("state")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {ctx.overview.consumers.map((consumer) => (
              <tr role="row" key={consumer.consumer}>
                <td role="cell" className={collection.cardTitle}>
                  {ctx.label(`service_${consumer.consumer}`, consumer.consumer)}
                  <span className={styles.key}>{consumer.consumer}</span>
                </td>
                <td role="cell" data-label={ctx.t("appliedVersion")}>{consumer.appliedVersionNo === null ? ctx.t("none") : configNumber(ctx.lang, consumer.appliedVersionNo)}</td>
                <td role="cell" data-label={ctx.t("currentVersion")}>{currentNo ? configNumber(ctx.lang, currentNo) : ctx.t("none")}</td>
                <td role="cell" data-label={ctx.t("reportedAt")}>{configDate(ctx.lang, consumer.reportedAt, true)}</td>
                <td role="cell" data-label={ctx.t("state")}>
                  {currentNo === 0 ? (
                    <Tag>{ctx.t("syncNothing")}</Tag>
                  ) : consumer.appliedVersionNo === null ? (
                    <Tag tone={collection.tagBad}>{ctx.t("syncNever")}</Tag>
                  ) : consumer.appliedVersionNo >= currentNo ? (
                    <Tag tone={collection.tagOk}>{ctx.t("syncOk")}</Tag>
                  ) : (
                    <Tag tone={collection.tagWarn}>{ctx.t("syncBehind")}</Tag>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function LoadError(props: { ctx: { lang: ConfigLang; t: (key: ConfigTextKey) => string }; code: string | null; onRetry: () => void }) {
  return (
    <Panel>
      <StatusBanner tone="error">{configErrorText(props.ctx.lang, props.code)}</StatusBanner>
      <div className={collection.actions}>
        <Button variant="secondary" onClick={props.onRetry}>{props.ctx.t("retry")}</Button>
      </div>
    </Panel>
  );
}

/** The whole configuration workspace: settings, drafts, versions, audit and synchronization. */
export function ConfigScreen(props: { lang: ConfigLang }) {
  const { lang } = props;
  const t = (key: ConfigTextKey) => CONFIG_TEXT[lang][key];
  const { data, loading, error, reload } = useConfigLoad<ConfigOverview>("/overview");
  const [tab, setTab] = usePageTab(TAB_IDS, "settings");
  const [target, setTarget] = useState<EditorTarget | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error" | "warning"; text: string } | null>(null);

  const ctx = useMemo<Ctx | null>(() => {
    if (!data) return null;
    const settings = new Map(data.settings.map((s) => [s.key, s]));
    const table = CONFIG_TEXT[lang] as Record<string, string>;
    return {
      lang,
      t: (key) => CONFIG_TEXT[lang][key],
      label: (key, fallback) => table[key] ?? fallback,
      overview: data,
      settings,
      published: new Map(data.current.entries.map((e) => [e.settingKey, e.value])),
      can: (permission) => data.me.permissions.includes(permission),
      name: (id, extra) => (id ? extra?.[id] ?? data.actors[id] ?? id : table.none),
      settingName: (key) => {
        const s = settings.get(key);
        return s ? (lang === "fa" ? s.labelFa : s.labelEn) : key;
      },
      show: (key, value) => displayValue(lang, settings.get(key), value),
    };
  }, [data, lang]);

  if (loading && !data) return <Panel><p className={collection.muted}>{t("loading")}</p></Panel>;
  if (!ctx || !data) return <LoadError ctx={{ lang, t }} code={error?.code ?? null} onRetry={reload} />;

  const panel = tabIds(TAB_BASE, tab);
  const edit = (next: EditorTarget) => {
    setNotice(null);
    setTarget(next);
  };
  const changed = (text: string) => {
    setNotice({ tone: "success", text });
    reload();
  };
  const failed = (code: string | null) => {
    setNotice({ tone: configOutcomeUnknown(code) ? "warning" : "error", text: configErrorText(lang, code) });
    if (code === "DRAFT_CHANGED" || code === "CONFIG_VERSION_CONFLICT") reload();
  };

  return (
    <div className={styles.page} lang={lang} dir={lang === "fa" ? "rtl" : "ltr"}>
      <dl className={styles.summary}>
        <div>
          <dt>{t("currentVersion")}</dt>
          <dd className={styles.versionNo}>{data.current.versionNo ? configNumber(lang, data.current.versionNo) : t("none")}</dd>
        </div>
        {data.current.versionNo ? (
          <>
            <div>
              <dt>{t("publishedAt")}</dt>
              <dd>{configDate(lang, data.current.publishedAt)}</dd>
            </div>
            <div>
              <dt>{t("publishedBy")}</dt>
              <dd>{ctx.name(data.current.publishedBy)}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {data.current.versionNo === 0 ? <StatusBanner tone="warning">{t("nothingPublished")}</StatusBanner> : null}
      {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
      <Tabs
        items={[
          { id: "settings", label: t("tabSettings") },
          { id: "drafts", label: t("tabDrafts"), count: data.drafts.length || null },
          { id: "versions", label: t("tabVersions") },
          { id: "audit", label: t("tabAudit") },
          { id: "sync", label: t("tabSync") },
        ]}
        value={tab}
        onChange={(next: TabId) => {
          setTarget(null);
          setNotice(null);
          setTab(next);
        }}
        label={t("tabsLabel")}
        idBase={TAB_BASE}
      />
      <div id={panel.panel} role="tabpanel" aria-labelledby={panel.tab} className={collection.stack}>
        {target ? (
          <Editor
            key={`${target.setting.key}-${target.draft?.draftId ?? "new"}`}
            ctx={ctx}
            target={target}
            onStale={reload}
            onCancel={() => setTarget(null)}
            onSaved={(missing) => {
              setTarget(null);
              if (missing.length) {
                setNotice({ tone: "warning", text: `${t("savedOk")} ${t("dependencyMissing")} ${missing.map((key) => ctx.settingName(key)).join(lang === "fa" ? "، " : ", ")}` });
                reload();
              } else changed(t("savedOk"));
              setTab("drafts");
            }}
          />
        ) : null}
        {tab === "settings" ? <SettingsTab ctx={ctx} onEdit={edit} onOpenDrafts={() => setTab("drafts")} /> : null}
        {tab === "drafts" ? <DraftsTab ctx={ctx} onEdit={edit} onChanged={changed} onError={failed} /> : null}
        {tab === "versions" ? <VersionsTab ctx={ctx} onRestore={edit} /> : null}
        {tab === "audit" ? <AuditTab ctx={ctx} /> : null}
        {tab === "sync" ? <SyncTab ctx={ctx} /> : null}
      </div>
    </div>
  );
}
