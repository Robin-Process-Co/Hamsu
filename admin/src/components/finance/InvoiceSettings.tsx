import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import {
  ACCOUNT_LIMIT, accountProblems, hiddenCharacters, OWN_TEXTS, parseAccountText, parseIssuance, parseReasonTexts, plainText, REASON_TEXT_LIMIT, reasonBody, settingsError, SETTINGS_WORDS,
  type AccountText, type Issuance, type ReasonText,
} from "../../lib/invoice-settings-view";
import { shortId } from "../../lib/receipt-view";
import { useAdminRead } from "../../lib/use-admin-read";
import { usePageTab } from "../../lib/use-page-tab";
import { useRequestStep } from "../../lib/use-request-step";
import { CheckField } from "../marketplace/CatalogControls";
import { SIGNED_OUT_NOTE } from "../RequestLists";
import styles from "../legal/legal.module.css";
import { Button } from "../ui/Button";
import { SelectInput, TextArea } from "../ui/Field";
import { Entries } from "../ui/Record";
import records from "../ui/Records.module.css";
import { Group, SheetBody, Term, Terms } from "../ui/Sheet";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";

type Mark = (name: string, edited: boolean) => void;
const by = (id: string): ReactNode => <bdi dir="ltr" title={id}>{shortId(id)}</bdi>;

/** Somebody else entered a text meanwhile. What they wrote is read and shown before the next attempt. */
const CHANGED_CODES: ReadonlyArray<string | null> = ["FEE_ACCOUNT_TEXT_CHANGED", "REASON_TEXT_CHANGED"];

/**
 * The version in force when the draft began. Another read, for example after a different text was saved, does not
 * replace it, or a colleague's text would be overwritten without a word. After a reported conflict the draft goes on
 * from the one version that was read then, and not from any later one.
 */
function useDraftVersion(current: number | null, edited: boolean) {
  const began = useRef<number | null | undefined>(undefined);
  const conflict = useRef(false);
  useEffect(() => {
    if (!edited) began.current = undefined;
    else if (conflict.current && current !== began.current) began.current = current;
    else return;
    conflict.current = false;
  });
  return {
    begin: () => { if (began.current === undefined) began.current = current; },
    refused: () => { conflict.current = true; },
    expected: () => (began.current === undefined ? current : began.current),
  };
}

/** One command of this page: where its result is said, and the read that follows it. */
function useSetting(reload: () => void, onConflict?: () => void) {
  const [notice, setNotice] = useState<string | null>(null);
  const step = useRequestStep({
    url: "/api/finance", staleCode: [], errorOf: settingsError, onStale: () => undefined,
    onSend: () => setNotice(null),
    onDone: (text) => { setNotice(text); reload(); },
    // The form and its text stay; what is in force beside them may be newer than what was shown.
    onRefused: (code) => {
      if (CHANGED_CODES.includes(code)) onConflict?.();
      reload();
    },
  });
  return { ...step, notice };
}

/** What became of the last command. The question it came from is gone, so the keyboard goes on from here. */
function Said({ text }: { text: string | null }) {
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => { if (text) said.current?.focus(); }, [text]);
  return text ? <div ref={said} tabIndex={-1} className={styles.question}><StatusBanner tone="success">{text}</StatusBanner></div> : null;
}

function Question(props: { name: string; yes: string; danger?: boolean; busy: boolean; onBack: () => void; onYes: () => void; children: ReactNode }) {
  const text = useRef<HTMLParagraphElement>(null);
  useEffect(() => text.current?.focus(), []);
  return (
    <div role="group" aria-label={props.name}>
      <p ref={text} tabIndex={-1} className={styles.question}>{props.children}</p>
      <div className={records.confirm}>
        <Button variant="ghost" disabled={props.busy} onClick={props.onBack}>انصراف</Button>
        <Button variant={props.danger ? "danger" : "primary"} disabled={props.busy} aria-busy={props.busy} onClick={props.onYes}>{props.yes}</Button>
      </div>
    </div>
  );
}

/** Reads one of the three settings. Until it is read for certain nothing of it is shown and nothing can be changed. */
function Setting<T>({ url, parse, children }: { url: string; parse: (body: unknown) => T | null; children: (data: T, reload: () => void) => ReactNode }) {
  const { data, failed, load } = useAdminRead(url, parse, SETTINGS_WORDS);
  const reload = useCallback(() => void load(), [load]);
  return (
    <>
      {failed ? (
        <SheetBody>
          <div className={styles.fields}>
            <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
            <div><Button variant="secondary" onClick={reload}>خواندن دوباره</Button></div>
          </div>
        </SheetBody>
      ) : null}
      {!data && !failed ? <SheetBody><p role="status">در حال بارگذاری…</p></SheetBody> : null}
      {data ? children(data, reload) : null}
    </>
  );
}

function IssuanceBody({ data, reload }: { data: Issuance; reload: () => void }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, notice, send } = useSetting(reload);
  const signedOut = useCommandHold().phase === "signed_out";
  const { enabled, changedAt, changedBy } = data.state;
  async function set(next: boolean) {
    await send("invoice-issuance", { enabled: next }, next ? "صدور صورتحساب روشن است." : "صدور صورتحساب خاموش است.");
    setAsking(false);
  }
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  return (
    <div data-issuance={enabled ? "on" : "off"}>
      <Group title="وضعیت صدور صورتحساب">
        <Said text={notice} />
        <Terms>
          <Term label="وضعیت"><Status tone={enabled ? "good" : "plain"}>{enabled ? "روشن" : "خاموش"}</Status></Term>
          <Term label="Invoice issuance"><bdi lang="en" dir="ltr">{enabled ? "Enabled" : "Disabled"}</bdi></Term>
          <Term label="آخرین تغییر">{changedAt ? <>{formatAdminDateTime(changedAt)}{changedBy ? <>، {by(changedBy)}</> : null}</> : "هنوز تغییری ثبت نشده است"}</Term>
          <Term label="نوع صورتحساب">{data.testInvoicesOnly ? "فقط آزمایشی، وقتی همهٔ پرداخت‌کنندگان کارمزد حساب آزمایشی داشته باشند" : null}</Term>
        </Terms>
      </Group>
      <Group title={enabled ? "خاموش کردن صدور" : "روشن کردن صدور"}>
        <div className={styles.fields}>
          {enabled || data.enableAvailable ? (
            <p>صدور به معامله‌هایی مربوط است که پس از روشن شدن آن برقرار می‌شوند. روشن کردن آن برای بدهی‌های ثبت‌شده در زمان خاموش بودن، خودبه‌خود صورتحساب صادر نمی‌کند. آن بدهی‌ها ثبت‌شده می‌مانند و صدور صورتحسابشان مرحلهٔ جدایی است.</p>
          ) : <StatusBanner tone="info">صدور صورتحساب را هنوز نمی‌شود روی این سرور روشن کرد، چون پیش‌نیازهای آن کامل نشده است.</StatusBanner>}
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
          {!enabled && !data.enableAvailable ? null : asking ? (
            <Question name={enabled ? "خاموش کردن صدور صورتحساب" : "روشن کردن صدور صورتحساب"} yes={enabled ? "خاموش شود" : "روشن شود"} danger={enabled} busy={busy} onBack={() => setAsking(false)} onYes={() => void set(!enabled)}>
              {enabled
                ? <><strong>صدور صورتحساب خاموش شود؟</strong> برای معامله‌های تازه صورتحسابی صادر نمی‌شود. صورتحساب‌های صادرشده می‌مانند.</>
                : <><strong>صدور صورتحساب روشن شود؟</strong> {data.testInvoicesOnly
                  ? "از این پس با برقراری معامله‌ای که همهٔ پرداخت‌کنندگان کارمزد آن حساب آزمایشی دارند، صورتحساب کارمزد آزمایشی صادر می‌شود."
                  : "از این پس با برقراری هر معامله، صورتحساب کارمزد صادر می‌شود."}</>}
            </Question>
          ) : <div><Button variant={enabled ? "secondary" : "primary"} onClick={() => setAsking(true)}>{enabled ? "خاموش کردن" : "روشن کردن"}</Button></div>}
        </div>
      </Group>
      <Group title="سابقهٔ تغییرها">
        <Entries empty="هنوز تغییری ثبت نشده است." items={data.history.map((change) => ({
          key: change.changeId, name: change.enabled ? "روشن شد" : "خاموش شد", state: <>{formatAdminDateTime(change.changedAt)}، {by(change.actorId)}</>,
        }))} />
      </Group>
    </div>
  );
}

/**
 * Only invented test content can be entered. Who may enter a real account, and whether a second person must approve it,
 * is an open decision of the owner, so elsewhere the text is shown and cannot be changed here.
 */
function AccountBody({ data, reload, onEdited }: { data: AccountText; reload: () => void; onEdited: Mark }) {
  const inForce = data.inForce?.text ?? null;
  const [typed, setTyped] = useState<string | null>(null);
  const [invented, setInvented] = useState(false);
  const [asking, setAsking] = useState<"enter" | "remove" | null>(null);
  const [checked, setChecked] = useState(false);
  const signedOut = useCommandHold().phase === "signed_out";
  const text = typed ?? inForce ?? "";
  const edited = typed !== null && plainText(typed) !== (inForce ?? "");
  const version = useDraftVersion(data.inForce?.versionNo ?? null, edited);
  const { busy, error, notice, send } = useSetting(reload, version.refused);
  const problems = checked ? accountProblems({ text, invented }) : {};
  useKeepsTypedText(edited);
  useEffect(() => onEdited("account", edited), [onEdited, edited]);

  function ask() {
    setChecked(true);
    if (Object.keys(accountProblems({ text, invented })).length === 0) setAsking("enter");
  }
  async function enter(next: string | null, done: string) {
    const sent = await send("fee-account-text", { text: next, testContent: true, expectedVersionNo: version.expected() }, done);
    setAsking(null);
    setInvented(false);
    setChecked(false);
    if (sent && next !== null) setTyped(null);
  }
  return (
    <div data-account={inForce === null ? "none" : "text"}>
      {signedOut ? <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody> : (
        <Group title="متنی که پرداخت‌کننده می‌بیند">
          <div className={styles.fields}>
            <Said text={notice} />
            {inForce === null ? <p>متنی ثبت نشده است. پرداخت‌کننده روی صورتحساب حسابی نمی‌بیند.</p> : (
              <>
                <div><Status tone={data.inForce!.testContent ? "wait" : "good"}>{data.inForce!.testContent ? "متن آزمایشی، فقط روی صورتحساب آزمایشی" : "متن واقعی"}</Status></div>
                <p className={styles.written}>{inForce}</p>
              </>
            )}
          </div>
        </Group>
      )}
      {!data.testContentOnly ? (
        signedOut ? null : <SheetBody><StatusBanner tone="info">متن حساب واقعی از این صفحه ثبت یا عوض نمی‌شود. شیوهٔ تأیید آن هنوز تعیین نشده است.</StatusBanner></SheetBody>
      ) : signedOut && !edited ? null : (
        <Group title="ثبت متن تازه">
          <div className={styles.fields}>
            <TextArea label="متن حساب کارمزد" requirement="required" rows={5} maxLength={ACCOUNT_LIMIT} value={text} error={problems.text} disabled={asking !== null || busy}
              hint="متن ساده، همان‌طور که با سطرهایش نوشته می‌شود. شمارهٔ حساب، کارت یا شبای واقعی ننویسید." onChange={(event) => { version.begin(); setTyped(event.target.value); }} />
            <CheckField label="این متن ساختگی است و هیچ حساب واقعی در آن نیست" checked={invented} disabled={asking !== null || busy} onChange={setInvented} />
            {problems.invented ? <StatusBanner tone="error">{problems.invented}</StatusBanner> : null}
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {asking === "enter" ? (
              <Question name="ثبت متن حساب کارمزد" yes="متن ثبت شود" busy={busy} onBack={() => setAsking(null)} onYes={() => void enter(plainText(text), "متن آزمایشی ثبت شد.")}>
                <strong>این متن جای متن فعلی را بگیرد؟</strong> از این پس همهٔ پرداخت‌کنندگان آن را روی صورتحساب‌های آزمایشی می‌بینند، همراه نشان آزمایشی.
              </Question>
            ) : asking === "remove" ? (
              <Question name="برداشتن متن حساب کارمزد" yes="متن برداشته شود" danger busy={busy} onBack={() => setAsking(null)} onYes={() => void enter(null, "متن برداشته شد.")}>
                <strong>متن فعلی برداشته شود؟</strong> پرداخت‌کننده دیگر حسابی روی صورتحساب نمی‌بیند. متن در سابقه می‌ماند.
              </Question>
            ) : (
              <div className={records.confirm}>
                <Button variant="primary" disabled={!edited} onClick={ask}>ثبت متن</Button>
                {inForce !== null ? <Button variant="secondary" disabled={edited} onClick={() => setAsking("remove")}>برداشتن متن</Button> : null}
              </div>
            )}
          </div>
        </Group>
      )}
      {signedOut ? null : (
        <Group title="متن‌های پیشین" note="پنجاه نسخهٔ آخر نشان داده می‌شود.">
          <Entries empty="هنوز متنی ثبت نشده است." items={data.versions.map((version) => ({
            key: String(version.versionNo),
            name: version.text === null ? "متن برداشته شد" : <span className={styles.written}>{version.text}</span>,
            state: <>{version.testContent ? "آزمایشی، " : ""}{formatAdminDateTime(version.enteredAt)}، {by(version.enteredBy)}</>,
          }))} />
        </Group>
      )}
    </div>
  );
}

const LANGUAGES = [{ id: "fa", label: "فارسی", dir: "rtl" }, { id: "en", label: "انگلیسی", dir: "ltr" }] as const;

function ReasonBody({ item, reload, onEdited }: { item: ReasonText; reload: () => void; onEdited: Mark }) {
  const inForce = { fa: item.inForce?.fa ?? "", en: item.inForce?.en ?? "" };
  const own = OWN_TEXTS[item.code];
  const [typed, setTyped] = useState<{ fa?: string; en?: string }>({});
  const [asking, setAsking] = useState(false);
  const signedOut = useCommandHold().phase === "signed_out";
  const form = { ...inForce, ...typed };
  const edited = LANGUAGES.some(({ id }) => plainText(form[id]) !== inForce[id]);
  const version = useDraftVersion(item.inForce?.versionNo ?? null, edited);
  const { busy, error, notice, send } = useSetting(reload, version.refused);
  const hidden = LANGUAGES.some(({ id }) => hiddenCharacters(form[id]) !== null);
  const shown = (language: "fa" | "en") => plainText(form[language]) || own[language];
  useKeepsTypedText(edited);
  useEffect(() => onEdited(item.code, edited), [onEdited, item.code, edited]);

  async function enter() {
    const sent = await send(`rejection-reason-texts/${item.code}`, reasonBody(form, version.expected()), "متن این دلیل ثبت شد.");
    setAsking(false);
    if (sent) setTyped({});
  }
  return (
    <div data-reason={inForce.fa || inForce.en ? "entered" : "own"}>
      {signedOut ? <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody> : (
        <Group title="متنی که پرداخت‌کننده می‌بیند">
          <Said text={notice} />
          <Terms>
            {LANGUAGES.map(({ id, label, dir }) => (
              <Term key={id} label={label} wide><bdi lang={id} dir={dir} className={styles.written}>{inForce[id] || own[id]}</bdi> {inForce[id] ? "(متن ثبت‌شده)" : "(متن خود برنامه)"}</Term>
            ))}
          </Terms>
        </Group>
      )}
      {signedOut && !edited ? null : (
        <Group title="ثبت متن تازه">
          <div className={styles.fields}>
            {LANGUAGES.map(({ id, label, dir }) => (
              <TextArea key={id} label={`متن ${label}`} requirement="optional" rows={2} lang={id} dir={dir} maxLength={REASON_TEXT_LIMIT} value={form[id]} error={hiddenCharacters(form[id])} disabled={asking || busy}
                hint={id === "fa" ? "خالی بماند، متن خود برنامه نشان داده می‌شود. نام یا اطلاعات کسی را ننویسید؛ این متن برای همه یکی است." : undefined}
                onChange={(event) => { version.begin(); setTyped({ ...typed, [id]: event.target.value }); }} />
            ))}
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {asking ? (
              <Question name="ثبت متن دلیل رد" yes="متن ثبت شود" busy={busy} onBack={() => setAsking(false)} onYes={() => void enter()}>
                <strong>متن این دلیل عوض شود؟</strong> پرداخت‌کنندگان، حتی برای رسیدهایی که پیش‌تر رد شده‌اند، این متن را می‌بینند: «<bdi lang="fa">{shown("fa")}</bdi>» و «<bdi lang="en" dir="ltr">{shown("en")}</bdi>»
              </Question>
            ) : <div><Button variant="primary" disabled={!edited || hidden} onClick={() => setAsking(true)}>ثبت متن</Button></div>}
          </div>
        </Group>
      )}
      {signedOut ? null : (
        <Group title="متن‌های پیشین" note="پنجاه نسخهٔ آخر هر دلیل نشان داده می‌شود.">
          <Entries empty="برای این دلیل متنی ثبت نشده است." items={item.versions.map((version) => ({
            key: String(version.versionNo),
            name: <>{LANGUAGES.map(({ id, label, dir }) => <span key={id} className={styles.written}>{label}: {version[id] ? <bdi lang={id} dir={dir}>{version[id]}</bdi> : "متن خود برنامه"}{id === "fa" ? "\n" : ""}</span>)}</>,
            state: <>{formatAdminDateTime(version.enteredAt)}، {by(version.enteredBy)}</>,
          }))} />
        </Group>
      )}
    </div>
  );
}

/** Every reason stays mounted, so what was typed for one is still there after a look at another. */
function ReasonsBody({ data, reload, onEdited }: { data: ReasonText[]; reload: () => void; onEdited: Mark }) {
  const [chosen, choose] = usePageTab(data.map((item) => item.code), data[0].code, "group");
  const signedOut = useCommandHold().phase === "signed_out";
  return (
    <>
      {signedOut ? null : (
        <SheetBody>
          <SelectInput label="دلیل رد رسید" value={chosen} onChange={(event) => choose(data.find((item) => item.code === event.target.value)?.code ?? chosen)}>
            {data.map((item) => <option key={item.code} value={item.code}>{OWN_TEXTS[item.code].fa}{item.inForce?.fa || item.inForce?.en ? " (متن ثبت‌شده دارد)" : ""}</option>)}
          </SelectInput>
        </SheetBody>
      )}
      {data.map((item) => <div key={item.code} data-code={item.code} hidden={item.code !== chosen}><ReasonBody item={item} reload={reload} onEdited={onEdited} /></div>)}
    </>
  );
}

export const IssuanceSetting = () => <Setting url="/api/finance/invoice-issuance" parse={parseIssuance}>{(data, reload) => <IssuanceBody data={data} reload={reload} />}</Setting>;
export const AccountSetting = ({ onEdited }: { onEdited: Mark }) => (
  <Setting url="/api/finance/fee-account-text" parse={parseAccountText}>{(data, reload) => <AccountBody data={data} reload={reload} onEdited={onEdited} />}</Setting>
);
export const ReasonsSetting = ({ onEdited }: { onEdited: Mark }) => (
  <Setting url="/api/finance/rejection-reason-texts" parse={parseReasonTexts}>{(data, reload) => <ReasonsBody data={data} reload={reload} onEdited={onEdited} />}</Setting>
);
