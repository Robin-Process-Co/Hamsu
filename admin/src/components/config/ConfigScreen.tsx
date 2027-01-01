import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CONFIG_TEXT, configDate, configErrorText, configNumber, dayProblem, displayValue, editorText, editorTiers, editorValue, editorWeek, unitLabel,
  type ConfigLang, type ConfigTextKey,
} from "../../lib/config-i18n";
import {
  WEEKDAYS, type ConfigAuditEntry, type ConfigDraft, type ConfigDraftStatus, type ConfigEditorDay, type ConfigEvidence, type ConfigOverview,
  type ConfigSetting, type ConfigTier, type ConfigVersionDetail, type ConfigVersionHead, type Weekday,
} from "../../lib/config-types";
import { configFetch, configOutcomeUnknown, useConfigLoad } from "../../lib/use-config-admin";
import { usePageTab, useUnsavedChangesGuard } from "../../lib/use-page-tab";
import collection from "../marketplace/marketplace.module.css";
import { Button } from "../ui/Button";
import { SelectInput, TextArea, TextInput } from "../ui/Field";
import filters from "../ui/FilterBar.module.css";
import { Fact, Facts, Openable } from "../ui/Record";
import records from "../ui/Records.module.css";
import { Beside, Flush, Folder, SheetBody, Strip, Term } from "../ui/Sheet";
import { Status, type StatusTone } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";
import { TabPanel, Tabs } from "../ui/Tabs";
import styles from "./config.module.css";

const TAB_IDS = ["settings", "drafts", "versions", "audit", "sync"] as const;
type TabId = (typeof TAB_IDS)[number];
const TAB_BASE = "config";
const CATEGORIES = ["publishing", "competition", "allocation", "fees", "documents", "retention"] as const;
type Category = (typeof CATEGORIES)[number];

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
const STATUS_TONE: Record<ConfigDraftStatus, StatusTone> = {
  draft: "wait", pending_approval: "wait", approved: "good", rejected: "bad",
  published: "good", superseded: "unsure", withdrawn: "unsure",
};
const separator = (lang: ConfigLang) => (lang === "fa" ? "، " : ", ");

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

/** The name of a setting leads its row; its key is the identifier the services use. */
function SettingCell(props: { ctx: Ctx; settingKey: string }) {
  return (
    <>
      <span className={records.title}>{props.ctx.settingName(props.settingKey)}</span>
      <span className={styles.key}>{props.settingKey}</span>
    </>
  );
}

/** Names a fact whose column title is hidden on a phone. */
function PhoneLabel(props: { children: string }) {
  return <span className={records.phoneLabel}>{props.children}: </span>;
}

type EditorTarget = { setting: ConfigSetting; draft?: ConfigDraft; preset?: unknown };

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

/** Creates or edits one draft: typed input, unit, documented value and the change it would make. */
function Editor(props: { ctx: Ctx; target: EditorTarget; onEdited: () => void; onSaved: (missing: string[]) => void; onStale: () => void; onCancel: () => void }) {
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
    props.onEdited();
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
      <div className={styles.editorHead}>
        <h2>{draft ? ctx.t("editorEdit") : ctx.t("editorNew")}: {ctx.settingName(setting.key)}</h2>
        <span className={styles.key}>{setting.key}</span>
      </div>
      <SheetBody>
      {draft?.status === "approved" ? <StatusBanner tone="warning">{ctx.t("editVoids")}</StatusBanner> : null}
      <Beside aside={(
        <dl className={styles.compare} aria-label={ctx.t("comparison")}>
          <dt>{ctx.t("from")}</dt>
          <dd>{current === undefined ? <span className={styles.unset}>{ctx.t("notSet")}</span> : ctx.show(setting.key, current)}</dd>
          <dt>{ctx.t("to")}</dt>
          <dd>{proposed === null ? <span className={styles.unset}>{ctx.t("none")}</span> : ctx.show(setting.key, proposed)}</dd>
          {setting.requires?.length ? (
            <>
              <dt>{ctx.t("requires")}</dt>
              <dd>{setting.requires.map((key) => ctx.settingName(key)).join(separator(ctx.lang))}</dd>
            </>
          ) : null}
        </dl>
      )}>
        <div className={styles.fields}>
          {setting.type === "tariff_schedule" ? (
            <TierEditor ctx={ctx} text={text} error={error} onChange={setText} />
          ) : setting.type === "weekly_hours" ? (
            <WeekEditor ctx={ctx} text={text} error={error} onChange={setText} />
          ) : setting.type === "enum" ? (
            <div className={styles.short}><SelectInput label={fieldLabel} value={text} error={error} requirement="required" onChange={(event) => setText(event.target.value)}>
              <option value="" />
              {(setting.allowed ?? []).map((option) => (
                <option key={option} value={option}>{ctx.label(`enum_${option}`, option)}</option>
              ))}
            </SelectInput></div>
          ) : (
            <div className={setting.type === "integer" || setting.type === "decimal" ? styles.short : undefined}><TextInput
              label={fieldLabel}
              value={text}
              error={error}
              requirement="required"
              ltr
              inputMode={setting.type === "integer" || setting.type === "decimal" ? "decimal" : undefined}
              autoComplete="off"
              hint={setting.type === "string_list" ? ctx.t("listHint") : undefined}
              onChange={(event) => setText(event.target.value)}
            /></div>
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
          <TextArea label={ctx.t("note")} hint={ctx.t("noteHint")} requirement="optional" rows={3} maxLength={500} value={note} onChange={(event) => {
              setNote(event.target.value);
              props.onEdited();
            }} />
        </div>
      </Beside>
      <div className={styles.editorFoot}>
        <Button type="submit" disabled={busy}>{draft ? ctx.t("saveChanges") : ctx.t("saveDraft")}</Button>
        <Button variant="secondary" disabled={busy} onClick={props.onCancel}>{ctx.t("cancel")}</Button>
      </div>
      </SheetBody>
    </form>
  );
}

function SettingsTab(props: { ctx: Ctx; onEdit: (target: EditorTarget) => void; onOpenDrafts: () => void }) {
  const { ctx } = props;
  const openDrafts = new Map(ctx.overview.drafts.map((d) => [d.settingKey, d]));
  const rowsOf = (category: string) => ctx.overview.settings.filter((s) => s.category === category);
  const groups = CATEGORIES.filter((category) => rowsOf(category).length > 0);
  const [group, setGroup] = usePageTab<Category>(groups, groups[0] ?? CATEGORIES[0], "group");
  const nameOf = (category: Category) => ctx.t(`category_${category}` as ConfigTextKey);
  return (
    <>
      {groups.length > 1 ? (
        <div className={styles.bar}>
          <fieldset className={filters.choices}>
            <legend className="visually-hidden">{ctx.t("settingGroup")}</legend>
            {groups.map((category) => (
              <label key={category} className={filters.choice}>
                <input type="radio" name="config-group" value={category} checked={category === group} onChange={() => setGroup(category)} />
                <span>{`${nameOf(category)} (${configNumber(ctx.lang, rowsOf(category).length)})`}</span>
              </label>
            ))}
          </fieldset>
        </div>
      ) : null}
      {groups.filter((category) => category === group).map((category) => {
        const rows = rowsOf(category);
        const title = nameOf(category);
        return (
          <Flush key={category}>
            <h2 className="visually-hidden">{title}</h2>
            {category === "retention" ? <p className={styles.intro}>{ctx.t("retentionNotice")}</p> : null}
            <div className={records.wrap} role="region" aria-label={title} tabIndex={0}>
              <table className={`${records.table} ${styles.settings}`} role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">{ctx.t("setting")}</th>
                    <th role="columnheader" scope="col">{ctx.t("publishedValue")}</th>
                    <th role="columnheader" scope="col">{ctx.t("usedBy")}</th>
                    <th role="columnheader" scope="col">{ctx.t("action")}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map((setting) => {
                    const has = ctx.published.has(setting.key);
                    const draft = openDrafts.get(setting.key);
                    return (
                      <tr role="row" className={records.row} key={setting.key}>
                        <td role="cell"><SettingCell ctx={ctx} settingKey={setting.key} /></td>
                        <td role="cell">
                          <PhoneLabel>{ctx.t("publishedValue")}</PhoneLabel>
                          {has ? <span className={styles.value}>{ctx.show(setting.key, ctx.published.get(setting.key))}</span> : null}
                          {setting.status === "open" ? (
                            <Status tone="unsure">{ctx.t("stateOpen")}</Status>
                          ) : has ? null : (
                            <Status tone="bad">{ctx.t("stateNotPublished")}</Status>
                          )}
                        </td>
                        <td role="cell">
                          <PhoneLabel>{ctx.t("usedBy")}</PhoneLabel>
                          {setting.consumers.map((c) => ctx.label(`service_${c}`, c)).join(separator(ctx.lang)) || ctx.t("usedByNone")}
                          <span className={records.sub}>
                            {setting.decisions.length ? <>{ctx.t("decision")} <bdi dir="ltr">{setting.decisions.join(", ")}</bdi></> : ctx.t("noDecision")}
                          </span>
                        </td>
                        <td role="cell">
                          {setting.status === "open" ? (
                            <span className={styles.note}>{ctx.t("stateOpenHint")}</span>
                          ) : draft ? (
                            <button type="button" className={styles.linkButton} onClick={props.onOpenDrafts}>
                              {ctx.t("hasDraft")} ({ctx.t(STATUS_TEXT[draft.status])})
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
          </Flush>
        );
      })}
    </>
  );
}

/** `onReason` tells whether a reason for a rejection is typed and not sent. */
function DraftsTab(props: { ctx: Ctx; onReason: (typed: boolean) => void; onEdit: (target: EditorTarget) => void; onChanged: (message: string) => void; onError: (code: string | null) => void }) {
  const { ctx } = props;
  const drafts = ctx.overview.drafts;
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { onReason } = props;
  const reasonTyped = reason.trim() !== "" && drafts.some((d) => d.draftId === rejecting);
  useEffect(() => {
    onReason(reasonTyped);
    return () => onReason(false);
  }, [reasonTyped, onReason]);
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

  if (!drafts.length) return <SheetBody><p className={collection.muted}>{ctx.t("draftsEmpty")}</p></SheetBody>;

  return (
    <>
      {confirming ? (
        <section className={styles.question} aria-labelledby="publish-title">
          <h2 id="publish-title">{ctx.t("publishTitle")}</h2>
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
        </section>
      ) : null}
      {ctx.can("config:publish") && publishable.length ? (
        <div className={`${styles.bar} ${styles.publishBar}`}>
          <span className={collection.muted}>{ctx.t("select")}: {configNumber(ctx.lang, chosen.length)} / {configNumber(ctx.lang, publishable.length)}</span>
          <Button disabled={busy || !chosen.length || confirming} onClick={() => setConfirming(true)}>{ctx.t("publishSelected")}</Button>
        </div>
      ) : null}
      <Flush>
      <div className={records.wrap} role="region" aria-label={ctx.t("tabDrafts")} tabIndex={0}>
        <table className={`${records.table} ${styles.drafts}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{ctx.t("setting")}</th>
              <th role="columnheader" scope="col">{ctx.t("change")}</th>
              <th role="columnheader" scope="col">{ctx.t("state")}</th>
              <th role="columnheader" scope="col">{ctx.t("author")}</th>
              <th role="columnheader" scope="col">{ctx.t("action")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {drafts.map((draft) => {
              const setting = ctx.settings.get(draft.settingKey);
              const mine = draft.authorIds.includes(ctx.overview.me.id);
              const stale = draft.decision !== null && draft.decision.draftRevision !== draft.revision;
              return (
                <Fragment key={draft.draftId}>
                <tr role="row" className={records.row}>
                  <td role="cell">
                    <SettingCell ctx={ctx} settingKey={draft.settingKey} />
                  </td>
                  <td role="cell"><PhoneLabel>{ctx.t("change")}</PhoneLabel>
                    <Diff ctx={ctx} settingKey={draft.settingKey} previous={ctx.published.get(draft.settingKey)} value={draft.value} />
                    {draft.note ? <p className={styles.note}>{draft.note}</p> : null}
                  </td>
                  <td role="cell">
                    <Status tone={STATUS_TONE[draft.status]}>{ctx.t(STATUS_TEXT[draft.status])}</Status>
                    {draft.decision && !stale ? (
                      <>
                        <span className={records.sub}>{ctx.t("reviewer")}: {ctx.name(draft.decision.approverId)}</span>
                        <span className={records.sub}>{configDate(ctx.lang, draft.decision.decidedAt)}</span>
                        {draft.decision.decision === "approved" && draft.authorIds.includes(draft.decision.approverId) ? <span className={records.sub}>{ctx.t("selfApproved")}</span> : null}
                        {draft.decision.justification ? <p className={styles.note}>{draft.decision.justification}</p> : null}
                      </>
                    ) : stale ? (
                      <span className={styles.note}>{ctx.t("approvalStale")}</span>
                    ) : null}
                  </td>
                  <td role="cell"><PhoneLabel>{ctx.t("author")}</PhoneLabel>
                    {draft.authorIds.map((id) => ctx.name(id)).join(separator(ctx.lang))}
                    <span className={records.sub}>{configDate(ctx.lang, draft.updatedAt)}</span>
                  </td>
                  <td role="cell">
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
                      {ctx.can("config:publish") && !draft.approvalValid && draft.status === "approved" && draft.decision && !stale && draft.authorIds.includes(draft.decision.approverId) ? (
                        <span className={styles.note}>{ctx.t("selfApprovedOther")}</span>
                      ) : null}
                      {ctx.can("config:approve") && draft.status === "pending_approval" ? (
                        mine && !ctx.overview.me.superAdmin ? (
                          <span className={styles.note}>{ctx.t("selfApproval")}</span>
                        ) : (
                          <>
                            {mine ? <span className={styles.note}>{ctx.t("selfApprovalSuperAdmin")}</span> : null}
                            <Button disabled={busy} onClick={() => void act(draft, "approve")}>{ctx.t("approve")}</Button>
                            <Button variant="danger" disabled={busy} onClick={() => { setRejecting(draft.draftId); setReason(""); setReasonError(null); }}>{ctx.t("reject")}</Button>
                          </>
                        )
                      ) : null}
                      {ctx.can("config:manage") && draft.status === "draft" ? <Button disabled={busy} onClick={() => void act(draft, "submit")}>{ctx.t("submit")}</Button> : null}
                    </div>
                    {/* What only changes the draft stands on a line of its own, apart from the decision about it. */}
                    {ctx.can("config:manage") ? (
                      <div className={styles.rowActions}>
                          {setting ? <Button variant="secondary" disabled={busy} onClick={() => props.onEdit({ setting, draft })}>{ctx.t("edit")}</Button> : null}
                          <Button variant="ghost" disabled={busy} onClick={() => void act(draft, "withdraw")}>{ctx.t("withdraw")}</Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
                {rejecting === draft.draftId ? (
                  <tr role="row" className={`${records.row} ${styles.reason}`}>
                    <td role="cell" colSpan={5}>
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
                    </td>
                  </tr>
                ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </Flush>
    </>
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
        <span className={records.sub}>
          {ctx.t("editors")}: {editors.map((id) => ctx.name(id, props.actors)).join(separator(ctx.lang))}
        </span>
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
    <div className={records.wrap} role="region" aria-label={ctx.t("history")} tabIndex={0}>
      <table className={records.table} role="table">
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
            <tr role="row" className={records.row} key={`${row.settingKey}-${index}`}>
              <td role="cell"><span className={records.title}>{configDate(ctx.lang, row.at, true)}</span></td>
              <td role="cell"><PhoneLabel>{ctx.t("setting")}</PhoneLabel>{ctx.settingName(row.settingKey)}</td>
              <td role="cell"><PhoneLabel>{ctx.t("action")}</PhoneLabel>{ctx.label(`event_${row.action}`, row.action)}</td>
              <td role="cell"><PhoneLabel>{ctx.t("operator")}</PhoneLabel>{ctx.name(row.actorId, props.actors)}</td>
              <td role="cell"><PhoneLabel>{ctx.t("revision")}</PhoneLabel>{configNumber(ctx.lang, row.revision)}</td>
              <td role="cell"><PhoneLabel>{ctx.t("change")}</PhoneLabel>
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
      <div className={records.wrap} role="region" aria-label={`${ctx.t("changes")} ${configNumber(ctx.lang, head.versionNo)}`} tabIndex={0}>
        <table className={records.table} role="table">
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
                <tr role="row" className={records.row} key={change.settingKey}>
                  <td role="cell"><SettingCell ctx={ctx} settingKey={change.settingKey} /></td>
                  <td role="cell"><PhoneLabel>{ctx.t("change")}</PhoneLabel>
                    <Diff ctx={ctx} settingKey={change.settingKey} previous={change.previous} value={change.value} />
                  </td>
                  <td role="cell"><PhoneLabel>{ctx.t("author")}</PhoneLabel><Contributors ctx={ctx} evidence={evidence.get(change.settingKey)} actors={data.actors} /></td>
                  <td role="cell"><PhoneLabel>{ctx.t("approver")}</PhoneLabel>
                    {ctx.name(evidence.get(change.settingKey)?.approverId, data.actors)}
                    {evidence.get(change.settingKey)?.approval === "self" ? <span className={records.sub}>{ctx.t("selfApproved")}</span> : null}
                    {evidence.get(change.settingKey)?.draftRevision ? (
                      <span className={records.sub}>
                        {ctx.t("approvedRevision")}: {configNumber(ctx.lang, evidence.get(change.settingKey)!.draftRevision!)}
                        {evidence.get(change.settingKey)?.approvedAt ? <>{separator(ctx.lang)}{configDate(ctx.lang, evidence.get(change.settingKey)!.approvedAt)}</> : null}
                      </span>
                    ) : null}
                  </td>
                  <td role="cell">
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
      <div>
        <Openable name={ctx.t("history")}>
          <EvidenceHistory ctx={ctx} evidence={data.version.approvalEvidence} actors={data.actors} />
        </Openable>
        <Openable name={ctx.t("allValues")} state={<span className={collection.muted}>{configNumber(ctx.lang, data.version.entries.length)}</span>}>
          <Facts>
            {data.version.entries.map((entry) => (
              <Fact key={entry.settingKey} label={ctx.settingName(entry.settingKey)}>{ctx.show(entry.settingKey, entry.value)}</Fact>
            ))}
          </Facts>
        </Openable>
      </div>
    </div>
  );
}

function VersionsTab(props: { ctx: Ctx; onRestore: (target: EditorTarget) => void }) {
  const { ctx } = props;
  const { data, loading, error, reload } = useConfigLoad<{ items: ConfigVersionHead[]; actors: Record<string, string> }>("/versions");
  const [open, setOpen] = useState<number | null>(null);
  if (loading) return <SheetBody><p className={collection.muted}>{ctx.t("loading")}</p></SheetBody>;
  if (error || !data) return <SheetBody><LoadError ctx={ctx} code={error?.code ?? null} onRetry={reload} /></SheetBody>;
  if (!data.items.length) return <SheetBody><p className={collection.muted}>{ctx.t("versionsEmpty")}</p></SheetBody>;
  return (
    <SheetBody>
      <p className={collection.muted}>{ctx.t("immutable")} {ctx.t("restoreHint")}</p>
      <div>
        {data.items.map((head) => (
          <Openable
            key={head.versionNo}
            open={open === head.versionNo}
            onToggle={(isOpen) => setOpen((now) => (isOpen ? head.versionNo : now === head.versionNo ? null : now))}
            name={`${ctx.t("version")} ${configNumber(ctx.lang, head.versionNo)}`}
            sub={[configDate(ctx.lang, head.publishedAt), ctx.name(head.publishedBy, data.actors), `${ctx.t("changes")}: ${configNumber(ctx.lang, head.changedKeys.length)}`].join(separator(ctx.lang))}
            state={head.isCurrent ? <Status tone="good">{ctx.t("current")}</Status> : null}
          >
            {open === head.versionNo ? <VersionDetail ctx={ctx} head={head} onRestore={props.onRestore} /> : null}
          </Openable>
        ))}
      </div>
    </SheetBody>
  );
}

function AuditTab(props: { ctx: Ctx }) {
  const { ctx } = props;
  const { data, loading, error, reload } = useConfigLoad<{ entries: ConfigAuditEntry[]; actors: Record<string, string> }>("/audit");
  if (loading) return <SheetBody><p className={collection.muted}>{ctx.t("loading")}</p></SheetBody>;
  if (error || !data) return <SheetBody><LoadError ctx={ctx} code={error?.code ?? null} onRetry={reload} /></SheetBody>;
  if (!data.entries.length) return <SheetBody><p className={collection.muted}>{ctx.t("auditEmpty")}</p></SheetBody>;
  const resultText = (status: string) => (status === "success" ? ctx.t("resultSuccess") : status === "denied" ? ctx.t("resultDenied") : ctx.t("resultFailure"));
  const tone = (status: string): StatusTone => (status === "success" ? "good" : status === "denied" ? "bad" : "unsure");
  return (
    <Flush>
      <div className={records.wrap} role="region" aria-label={ctx.t("tabAudit")} tabIndex={0}>
        <table className={records.table} role="table">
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
                <tr role="row" className={records.row} key={`${entry.at}-${index}`}>
                  <td role="cell"><span className={records.title}>{configDate(ctx.lang, entry.at, true)}</span></td>
                  <td role="cell"><PhoneLabel>{ctx.t("operator")}</PhoneLabel>{ctx.name(entry.actorId, data.actors)}</td>
                  <td role="cell">
                    {ctx.label(`act_${base}`, base)}
                    {entry.action.endsWith(".denied") ? ` (${ctx.t("denied")})` : ""}
                  </td>
                  <td role="cell"><PhoneLabel>{ctx.t("result")}</PhoneLabel><Status tone={tone(entry.status)}>{resultText(entry.status)}</Status></td>
                  <td role="cell"><PhoneLabel>{ctx.t("detail")}</PhoneLabel>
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
    </Flush>
  );
}

function SyncTab(props: { ctx: Ctx }) {
  const { ctx } = props;
  const currentNo = ctx.overview.current.versionNo;
  return (
    <Flush>
      <p className={styles.intro}>{ctx.t("syncExplain")}</p>
      <div className={records.wrap} role="region" aria-label={ctx.t("tabSync")} tabIndex={0}>
        <table className={records.table} role="table">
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
              <tr role="row" className={records.row} key={consumer.consumer}>
                <td role="cell">
                  <span className={records.title}>{ctx.label(`service_${consumer.consumer}`, consumer.consumer)}</span>
                  <span className={styles.key}>{consumer.consumer}</span>
                </td>
                <td role="cell"><PhoneLabel>{ctx.t("appliedVersion")}</PhoneLabel>{consumer.appliedVersionNo === null ? ctx.t("none") : configNumber(ctx.lang, consumer.appliedVersionNo)}</td>
                <td role="cell"><PhoneLabel>{ctx.t("currentVersion")}</PhoneLabel>{currentNo ? configNumber(ctx.lang, currentNo) : ctx.t("none")}</td>
                <td role="cell"><PhoneLabel>{ctx.t("reportedAt")}</PhoneLabel>{configDate(ctx.lang, consumer.reportedAt, true)}</td>
                <td role="cell"><PhoneLabel>{ctx.t("state")}</PhoneLabel>
                  {currentNo === 0 ? (
                    <Status tone="unsure">{ctx.t("syncNothing")}</Status>
                  ) : consumer.appliedVersionNo === null ? (
                    <Status tone="bad">{ctx.t("syncNever")}</Status>
                  ) : consumer.appliedVersionNo >= currentNo ? (
                    <Status tone="good">{ctx.t("syncOk")}</Status>
                  ) : (
                    <Status tone="wait">{ctx.t("syncBehind")}</Status>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Flush>
  );
}

function LoadError(props: { ctx: { lang: ConfigLang; t: (key: ConfigTextKey) => string }; code: string | null; onRetry: () => void }) {
  return (
    <div>
      <StatusBanner tone="error">{configErrorText(props.ctx.lang, props.code)}</StatusBanner>
      <div className={collection.actions}>
        <Button variant="secondary" onClick={props.onRetry}>{props.ctx.t("retry")}</Button>
      </div>
    </div>
  );
}

/** The whole configuration workspace: settings, drafts, versions, audit and synchronization. */
export function ConfigScreen(props: { lang: ConfigLang }) {
  const { lang } = props;
  const t = (key: ConfigTextKey) => CONFIG_TEXT[lang][key];
  const { data, loading, error, reload } = useConfigLoad<ConfigOverview>("/overview");
  const [tab, setTab] = usePageTab(TAB_IDS, "settings");
  const [target, setTarget] = useState<EditorTarget | null>(null);
  // The editor belongs to the tab it was opened from, and stays there with its text while another tab is read.
  const [targetTab, setTargetTab] = useState<TabId>("settings");
  const [edited, setEdited] = useState(false);
  const [reasonTyped, setReasonTyped] = useState(false);
  useUnsavedChangesGuard(edited || reasonTyped);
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

  if (loading && !data) return <p className={collection.muted}>{t("loading")}</p>;
  if (!ctx || !data) return <LoadError ctx={{ lang, t }} code={error?.code ?? null} onRetry={reload} />;

  const close = () => {
    setTarget(null);
    setEdited(false);
  };
  const mayDiscard = () => !edited || window.confirm(t("discardEdit"));
  const edit = (next: EditorTarget) => {
    if (!mayDiscard()) return;
    setNotice(null);
    setEdited(false);
    setTarget(next);
    setTargetTab(tab);
  };
  /** While a value is being edited, its editor takes the place of the list it was opened from. */
  const editing = (id: TabId) => target !== null && targetTab === id;
  const mark = (id: TabId) => edited && editing(id);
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
      <Strip>
        <Term label={t("currentVersion")}>{data.current.versionNo ? configNumber(lang, data.current.versionNo) : t("none")}</Term>
        {data.current.versionNo ? <Term label={t("publishedAt")}>{configDate(lang, data.current.publishedAt)}</Term> : null}
        {data.current.versionNo ? <Term label={t("publishedBy")}>{ctx.name(data.current.publishedBy)}</Term> : null}
      </Strip>
      {data.current.versionNo === 0 ? <StatusBanner tone="warning">{t("nothingPublished")}</StatusBanner> : null}
      {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
      <Folder>
      <Tabs
        items={[
          { id: "settings", label: t("tabSettings"), edited: mark("settings") },
          { id: "drafts", label: t("tabDrafts"), count: data.drafts.length || null, edited: mark("drafts") || reasonTyped },
          { id: "versions", label: t("tabVersions"), edited: mark("versions") },
          { id: "audit", label: t("tabAudit") },
          { id: "sync", label: t("tabSync") },
        ]}
        value={tab}
        onChange={(next: TabId) => {
          setNotice(null);
          setTab(next);
        }}
        label={t("tabsLabel")}
        idBase={TAB_BASE}
      />
      {TAB_IDS.map((id) => (
        <TabPanel key={id} idBase={TAB_BASE} id={id} active={tab === id} lazy>
          {target && editing(id) ? (
            <Editor
              key={`${target.setting.key}-${target.draft?.draftId ?? "new"}`}
              ctx={ctx}
              target={target}
              onEdited={() => setEdited(true)}
              onStale={reload}
              onCancel={() => {
                if (mayDiscard()) close();
              }}
              onSaved={(missing) => {
                close();
                if (missing.length) {
                  setNotice({ tone: "warning", text: `${t("savedOk")} ${t("dependencyMissing")} ${missing.map((key) => ctx.settingName(key)).join(lang === "fa" ? "، " : ", ")}` });
                  reload();
                } else changed(t("savedOk"));
                setTab("drafts");
              }}
            />
          ) : null}
          {/* Hidden, not removed: what is ticked or typed among the drafts comes back with the tab. */}
          {id === "drafts" ? (
            <div hidden={editing(id)}>
              <DraftsTab ctx={ctx} onReason={setReasonTyped} onEdit={edit} onChanged={changed} onError={failed} />
            </div>
          ) : null}
          {id === tab && !editing(id) ? (
            <>
              {id === "settings" ? <SettingsTab ctx={ctx} onEdit={edit} onOpenDrafts={() => setTab("drafts")} /> : null}
              {id === "versions" ? <VersionsTab ctx={ctx} onRestore={edit} /> : null}
              {id === "audit" ? <AuditTab ctx={ctx} /> : null}
              {id === "sync" ? <SyncTab ctx={ctx} /> : null}
            </>
          ) : null}
        </TabPanel>
      ))}
      </Folder>
    </div>
  );
}
