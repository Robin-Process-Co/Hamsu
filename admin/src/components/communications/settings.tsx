/** Organizational contacts, templates with two-person publication, and channel routes. */
import { useEffect, useState, type FormEvent } from "react";
import { normalizeOtpInput } from "../../lib/otp-digits";
import { usePageTab } from "../../lib/use-page-tab";
import { Button } from "../ui/Button";
import { TextArea, TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { Openable } from "../ui/Record";
import { StatusBanner } from "../ui/StatusBanner";
import { TabPanel, Tabs } from "../ui/Tabs";
import { CommandState, Confirm, DataTable, Gate, Tag, num, useCommand, type Can } from "./kit";
import { CHANNELS, EVENTS } from "./operations";
import { CommandRefused } from "./sms-providers";
import { useKeepsTypedText } from "../../lib/admin-command";
import styles from "./comms.module.css";

export type Contact = { contactId: string; label: string; phone: string | null; email: string | null; phoneVerified: boolean; emailVerified: boolean; active: boolean; version: number };
export type Group = { groupId: string; name: string; members: string[]; active?: boolean };
export type Route = { eventType: string; groupId: string; channel: "sms" | "email"; reachable?: boolean };
export type Template = { templateKey: string; channel: "in_app" | "sms" | "email"; locale: "fa-IR" | "en-US"; version: number; status: "draft" | "active"; subject: string | null; body: string; ownDraft?: boolean; needsWriter?: boolean };

const LOCALES = { "fa-IR": { label: "فارسی", lang: "fa", dir: "rtl" }, "en-US": { label: "انگلیسی", lang: "en", dir: "ltr" } } as const;
// Each language has its own versions, so both are part of a text's identity.
const textKey = (t: Template) => `${t.templateKey}-${t.locale}-${t.version}`;

const reach = (value: string | null, verified: boolean) =>
  value ? <><bdi dir="ltr">{value}</bdi> <Tag tone={verified ? "good" : "warn"}>{verified ? "تأیید شده" : "تأیید نشده"}</Tag></> : "—";

export function Groups({ can, contacts, groups, onAddGroup, onGroupActive, onMember, onEdited }: {
  can: Can; contacts: Contact[]; groups: Group[];
  onAddGroup: (name: string) => Promise<unknown>; onGroupActive: (groupId: string, active: boolean) => Promise<unknown>;
  onMember: (groupId: string, contactId: string, member: boolean) => Promise<unknown>;
  /** Says whether a typed name was not sent yet. Must be stable between renders. */
  onEdited?: (edited: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [disabling, setDisabling] = useState<Group | null>(null);
  const edited = name.trim() !== "";
  useEffect(() => onEdited?.(edited), [onEdited, edited]);
  const command = useCommand();
  const manage = can("communications:recipients_manage");
  if (!can("communications:view")) return null;
  return (
    <div className={styles.stack}>
      <CommandState busy={command.busy} unknown={command.unknown} refused={command.refused} hasText />
      <Panel title="گروه‌های گیرنده">
        <p className={styles.muted}>عضویت فقط تعیین می‌کند چه کسی پیام می‌گیرد و هیچ مجوزی نمی‌دهد. پیام تنها به نشانی تأییدشدهٔ گیرندهٔ فعال می‌رود.</p>
        {groups.map((g) => (
          <fieldset key={g.groupId} className={styles.channel}>
            <legend>{g.name} {g.active === false ? <Tag>غیرفعال</Tag> : null}</legend>
            {contacts.map((c) => (
              <label key={c.contactId} className={styles.check}>
                <input type="checkbox" checked={g.members.includes(c.contactId)} disabled={!manage || command.busy}
                  onChange={(e) => void command.run(() => onMember(g.groupId, c.contactId, e.target.checked))} />
                {c.label}
              </label>
            ))}
            {manage ? (
              <div>
                <Button variant="secondary" disabled={command.busy} onClick={() => (g.active === false ? void command.run(() => onGroupActive(g.groupId, true)) : setDisabling(g))}>
                  {g.active === false ? `فعال‌سازی «${g.name}»` : `غیرفعال‌سازی «${g.name}»`}
                </Button>
              </div>
            ) : null}
          </fieldset>
        ))}
        {disabling ? (
          <Confirm text={`«${disabling.name}» تا فعال‌سازی دوباره پیامی دریافت نمی‌کند.`} action="غیرفعال‌سازی گروه" keep="گروه فعال بماند" busy={command.busy}
            onConfirm={() => { const id = disabling.groupId; setDisabling(null); void command.run(() => onGroupActive(id, false)); }} onCancel={() => setDisabling(null)} />
        ) : null}
        {manage ? (
          <form className={styles.row} noValidate onSubmit={(e) => { e.preventDefault(); if (name.trim()) void command.run(() => onAddGroup(name.trim()), () => setName("")); }}>
            <TextInput label="نام گروه تازه" value={name} readOnly={command.busy} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={command.busy}>ساخت گروه</Button>
          </form>
        ) : null}
      </Panel>
    </div>
  );
}

export function Contacts({ can, contacts, groups, onAdd, onToggle, onSendCode, onConfirm, onEdited, groupSummary = true }: {
  /** Off where the groups themselves are listed beside the contacts. */
  groupSummary?: boolean;
  can: Can; contacts: Contact[]; groups: Group[];
  onSendCode: (contactId: string, channel: "sms" | "email") => Promise<unknown>;
  onConfirm: (contactId: string, channel: "sms" | "email", code: string) => boolean | Promise<boolean>;
  onAdd: (input: { label: string; phone: string; email: string }) => Promise<unknown>; onToggle: (contactId: string) => Promise<unknown>;
  /** Says whether typed values were not sent yet. Must be stable between renders. */
  onEdited?: (edited: boolean) => void;
}) {
  const [form, setForm] = useState({ label: "", phone: "", email: "" });
  const command = useCommand();
  const [error, setError] = useState<string | null>(null);
  const manage = can("communications:recipients_manage");
  const [deactivating, setDeactivating] = useState<Contact | null>(null);
  const [pending, setPending] = useState<{ id: string; channel: "sms" | "email"; code: string; wrong: boolean } | null>(null);
  const edited = [form.label, form.phone, form.email].some((value) => value.trim() !== "") || pending !== null;
  useEffect(() => onEdited?.(edited), [onEdited, edited]);
  const verify = (c: Contact) => ([["sms", c.phone, c.phoneVerified], ["email", c.email, c.emailVerified]] as const)
    .filter(([, value, verified]) => value && !verified && c.active)
    .map(([channel]) => (
      <Button key={channel} variant="secondary" disabled={command.busy}
        onClick={() => void command.run(() => onSendCode(c.contactId, channel), () => setPending({ id: c.contactId, channel, code: "", wrong: false }))}>
        {channel === "sms" ? "ارسال کد به شماره" : "ارسال کد به ایمیل"}
      </Button>
    ));
  function confirm(event: FormEvent) {
    event.preventDefault();
    if (!pending) return;
    const asked = pending;
    void command.run(async () => {
      setPending((await onConfirm(asked.id, asked.channel, asked.code.trim())) ? null : { ...asked, wrong: true });
    });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.label.trim() || (!form.phone.trim() && !form.email.trim())) {
      setError("نام و دست‌کم یکی از شماره یا ایمیل را وارد کنید.");
      return;
    }
    setError(null);
    void command.run(() => onAdd(form), () => setForm({ label: "", phone: "", email: "" }));
  }
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <div className={styles.stack}>
        <CommandState busy={command.busy} unknown={command.unknown} refused={command.refused} hasText />
        <Panel title="گیرندگان">
          <DataTable
            label="گیرندگان" rows={contacts} rowKey={(c) => c.contactId} empty="هنوز گیرنده‌ای ثبت نشده؛ پیامک و ایمیل هشدار ارسال نمی‌شود."
            columns={[
              { label: "نام", cell: (c) => c.label },
              { label: "شماره", cell: (c) => reach(c.phone, c.phoneVerified) },
              { label: "ایمیل", cell: (c) => reach(c.email, c.emailVerified) },
              { label: "وضعیت", cell: (c) => <Tag tone={c.active ? "good" : "plain"}>{c.active ? "فعال" : "غیرفعال"}</Tag> },
              ...(manage ? [{ label: "عملیات", cell: (c: Contact) => <div className={styles.row}><Button variant="secondary" disabled={command.busy} onClick={() => (c.active ? setDeactivating(c) : void command.run(() => onToggle(c.contactId)))}>{c.active ? "غیرفعال‌سازی" : "فعال‌سازی"}</Button>{verify(c)}</div> }] : []),
            ]}
          />
        </Panel>
        {deactivating ? (
          <Confirm text={`«${deactivating.label}» دیگر هیچ هشداری دریافت نمی‌کند.`} action="غیرفعال‌سازی گیرنده" keep="فعال بماند" busy={command.busy}
            onConfirm={() => { const id = deactivating.contactId; setDeactivating(null); void command.run(() => onToggle(id)); }} onCancel={() => setDeactivating(null)} />
        ) : null}
        {manage && pending ? (
          <Panel title="تأیید نشانی گیرنده">
            <form className={styles.stack} onSubmit={confirm} noValidate>
              <p className={styles.muted}>کد شش‌رقمی ارسال‌شده به گیرنده را وارد کنید. کد پنج دقیقه اعتبار دارد و پس از پنج ورود نادرست باطل می‌شود.</p>
              <div className={styles.row}>
                <TextInput label="کد تأیید" ltr inputMode="numeric" autoComplete="off" value={pending.code} onChange={(e) => setPending({ ...pending, code: normalizeOtpInput(e.target.value), wrong: false })} />
                <Button type="submit" disabled={command.busy || pending.code.trim().length !== 6}>تأیید</Button>
                <Button variant="ghost" onClick={() => setPending(null)}>انصراف</Button>
              </div>
              {pending.wrong ? <StatusBanner tone="error">کد پذیرفته نشد.</StatusBanner> : null}
            </form>
          </Panel>
        ) : null}
        {manage ? (
          <Panel title="افزودن گیرنده">
            <form className={styles.stack} onSubmit={submit} noValidate>
              <div className={styles.row}>
                <TextInput label="نام یا سمت" requirement="required" value={form.label} readOnly={command.busy} onChange={(e) => setForm({ ...form, label: e.target.value })} />
                <TextInput label="شماره همراه" requirement="conditional" ltr inputMode="tel" value={form.phone} readOnly={command.busy} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                <TextInput label="ایمیل سازمانی" requirement="conditional" ltr type="email" value={form.email} readOnly={command.busy} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
              <p className={styles.muted}>گیرنده تا پیش از تأیید شماره یا ایمیل پیامی دریافت نمی‌کند.</p>
              <div><Button type="submit" disabled={command.busy}>ثبت گیرنده</Button></div>
            </form>
          </Panel>
        ) : null}
        {groupSummary ? <Panel title="گروه‌ها">
          <DataTable
            label="گروه‌های گیرنده" rows={groups} rowKey={(g) => g.groupId} empty="گروهی ساخته نشده است."
            columns={[
              { label: "گروه", cell: (g) => g.name },
              { label: "اعضا", cell: (g) => contacts.filter((c) => g.members.includes(c.contactId)).map((c) => c.label).join("، ") || "—" },
              { label: "تعداد", cell: (g) => num(g.members.length) },
            ]}
          />
        </Panel> : null}
      </div>
    </Gate>
  );
}

const TEMPLATE_CHANNELS = ["sms", "email", "in_app"] as const;
/** Who may publish (D-352). Without an answer the stricter rule is shown. */
export type Publication = { open: boolean; twoPerson?: boolean; superAdmin?: boolean; version?: number };
export type TemplateVersion = { version: number; status: "draft" | "active" | "retired"; subject: string | null; body: string; createdAt: string };

const NAMES: Record<string, string> = { "registration.access_code": "کد تأیید شماره موبایل" };
const VERSION_STATES = { draft: "پیش‌نویس", active: "فعال", retired: "کنارگذاشته" } as const;
const REFUSALS: Record<string, string> = {
  TEMPLATE_CODE_REQUIRED: "متن باید {{code}} را دقیقاً یک بار داشته باشد.",
  TEMPLATE_LINK_NOT_ALLOWED: "در این متن پیوند مجاز نیست.",
  TEMPLATE_CHARACTERS_NOT_ALLOWED: "متن نویسهٔ نامرئی یا کنترلی دارد. آن را پاک کنید و دوباره بنویسید.",
  TEMPLATE_TOO_LONG: "متن از دو بخش پیامک بلندتر است.",
  TEMPLATE_VARIABLE_NOT_ALLOWED: "متن متغیری دارد که این قالب ندارد.",
  VERSION_CONFLICT: "پیش‌نویس در این فاصله تغییر کرده است. فهرست دوباره خوانده شد؛ متن شما مانده است.",
  WRITER_REQUIRED: "این متن آماده هنوز نویسنده‌ای ندارد. نخست آن را ذخیره کنید؛ سپس شخص دیگری منتشر می‌کند.",
  SUPER_ADMIN_REQUIRED: "فقط Super Admin می‌تواند حالت انتشار را تغییر دهد.",
  SELF_PUBLICATION: "نویسندهٔ پیش‌نویس نمی‌تواند آن را منتشر کند.",
  PUBLICATION_DISABLED: "انتشار هنوز فعال نشده است.",
};

/** As the service refuses them: they can hide or reorder what is read. */
const HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200d-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const hiddenError = (value: string) =>
  (HIDDEN.test(value.replace(/\r\n/g, "\n").trim()) ? "این متن نویسهٔ نامرئی دارد. آن را پاک کنید و دوباره بنویسید." : null);

export function Templates({ can, templates, publicationOpen, publication, onPublicationMode, onSaveDraft, onPublish, onHistory, onRestore, onReload }: {
  can: Can; templates: Template[]; publicationOpen: boolean;
  publication?: Publication;
  onPublicationMode?: (twoPerson: boolean) => Promise<unknown>;
  onSaveDraft: (templateKey: string, channel: Template["channel"], locale: Template["locale"], body: string, subject: string) => Promise<unknown>;
  onPublish: (template: Template) => Promise<unknown>;
  onHistory?: (template: Template) => Promise<TemplateVersion[]>;
  onRestore?: (template: Template, version: number) => Promise<unknown>;
  /** Reads the list again; the typed text stays. */
  onReload?: () => Promise<unknown>;
}) {
  const [channel, setChannel] = usePageTab<Template["channel"]>(TEMPLATE_CHANNELS, "sms");
  const [editing, setEditing] = useState<{ text: string; status: Template["status"]; body: string; saved: string; subject: string; savedSubject: string } | null>(null);
  const dirty = editing !== null && (editing.body !== editing.saved || editing.subject !== editing.savedSubject);
  // The page frame asks before such text is lost, and keeps it through a sign-out; it stays in memory only.
  useKeepsTypedText(dirty);
  const [said, setSaid] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  // The editor belongs to a text, not to a version: a re-read never drops what was typed.
  const textOf = (t: Template) => `${t.templateKey}-${t.channel}-${t.locale}`;
  const sameText = templates.filter((t) => editing && textOf(t) === editing.text);
  const editorHost = sameText.find((t) => t.status === editing?.status) ?? sameText[0];
  /** The one text whose words are in sight; the others show their name and state. */
  const [opened, setOpened] = useState<string | null>(null);
  const rowOf = (t: Pick<Template, "templateKey" | "channel" | "locale" | "status">) => `${t.templateKey}-${t.channel}-${t.locale}-${t.status}`;
  // A re-read may move the editor to the other version of its text: that one opens, so the typed words stay in sight.
  const editorRow = editing && editorHost ? rowOf(editorHost) : null;
  useEffect(() => {
    if (editorRow) setOpened(editorRow);
  }, [editorRow]);
  const command = useCommand();
  const oneMode = publication?.twoPerson === false;
  /** The Super Admin in one-person mode needs no second person. */
  const alone = oneMode && publication?.superAdmin === true;
  const [refusal, setRefusal] = useState<string | null>(null);
  const [history, setHistory] = useState<{ key: string; versions: TemplateVersion[] | null } | null>(null);
  // A refusal proves that nothing changed; any other failure leaves the outcome unknown.
  const attempt = (action: () => Promise<unknown>, done?: () => void) => {
    setRefusal(null);
    setSaid(null);
    return command.run(async () => {
      try {
        await action();
      } catch (err) {
        if (!(err instanceof CommandRefused)) throw err;
        setRefusal(REFUSALS[err.code] ?? "درخواست پذیرفته نشد. چیزی تغییر نکرد.");
        if (err.code === "VERSION_CONFLICT") await onReload?.();
        return;
      }
      done?.();
    });
  };
  const openHistory = async (t: Template) => {
    const key = textKey(t);
    setHistory({ key, versions: null });
    setRefusal(null);
    try {
      const versions = await onHistory!(t);
      setHistory((now) => (now?.key === key ? { key, versions } : now));
    } catch {
      setHistory(null);
      setRefusal("تاریخچه خوانده نشد.");
    }
  };
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  // Leaving an edited text asks first.
  const leave = (next: () => void) => {
    if (command.busy) return;
    command.reset();
    if (dirty) setDiscard(() => next);
    else next();
  };
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <div className={styles.stack}>
        <p className={styles.muted}>{alone ? "در حالت تک‌نفره، Super Admin می‌تواند متن خود را منتشر کند؛ دیگران به منتشرکنندهٔ دیگری نیاز دارند." : "هیچ‌یک از نویسندگان یک پیش‌نویس نمی‌توانند آن را منتشر کنند."} متن منتشرنشده ارسال نمی‌شود{publicationOpen ? "" : " و انتشار تا فعال‌سازی صریح بسته است"}.</p>
        {publication?.superAdmin && onPublicationMode ? (
          <div className={styles.row}>
            <span>انتشار متن‌ها: {oneMode ? "تک‌نفره (Super Admin)" : "دونفره"}</span>
            <Button variant="secondary" disabled={command.busy} onClick={() => void attempt(() => onPublicationMode(oneMode))}>
              {oneMode ? "دونفره شود" : "تک‌نفره شود"}
            </Button>
          </div>
        ) : null}
        <Tabs label="کانال قالب" idBase="template" value={channel} onChange={(id) => leave(() => { setChannel(id); setEditing(null); setOpened(null); })}
          items={TEMPLATE_CHANNELS.map((id) => ({ id, label: CHANNELS[id] }))} />
        {discard ? (
          <Confirm text="متن ذخیره‌نشده حذف می‌شود." action="حذف متن" keep="ادامهٔ ویرایش"
            onConfirm={() => { discard(); setDiscard(null); }} onCancel={() => setDiscard(null)} />
        ) : null}
        <CommandState busy={command.busy} unknown={command.unknown} refused={command.refused} hasText={!!editing} />
        {refusal ? <StatusBanner tone="error">{refusal}</StatusBanner> : null}
        {said ? <StatusBanner tone="success">{said}</StatusBanner> : null}
        <TabPanel idBase="template" id={channel} active>
          <div>
            {templates.filter((t) => t.channel === channel).map((t) => (
              <Openable key={rowOf(t)} name={`${EVENTS[t.templateKey] ?? NAMES[t.templateKey] ?? t.templateKey} (${LOCALES[t.locale].label})`}
                state={(
                  <span className={styles.row}>
                    {editorHost === t && dirty ? <Tag tone="warn">متن ذخیره‌نشده</Tag> : null}
                    <span className={styles.muted}>
                      <Tag tone={t.status === "active" ? "good" : "warn"}>{t.status === "active" ? "فعال" : "پیش‌نویس"}</Tag> نسخه {num(t.version)}
                    </span>
                  </span>
                )}
                open={opened === rowOf(t)}
                onToggle={(open) => setOpened((now) => (open ? rowOf(t) : now === rowOf(t) ? null : now))}>
                <div className={styles.stack}>
                  {t.subject ? <strong lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}>{t.subject}</strong> : null}
                  <p className={styles.sent} lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}>{t.body}</p>
                  {editorHost === t && editing ? (
                    <>
                      {t.templateKey === "registration.access_code" || t.templateKey === "confirmation.code" ? <p className={styles.muted}>{"{{code}}"} دقیقاً یک بار، بدون پیوند، حداکثر دو بخش پیامک.</p> : null}
                      {t.templateKey.startsWith("confirmation.") && t.templateKey !== "confirmation.code" ? <p className={styles.muted}>تنها متغیر مجاز {"{{deadline}}"} است و فقط در متنی که مهلت دارد. پیامک: بدون پیوند، حداکثر دو بخش.</p> : null}
                      {channel === "sms" ? null : <TextInput label="عنوان پیش‌نویس تازه" requirement="required" error={hiddenError(editing.subject)} maxLength={200} value={editing.subject} readOnly={command.busy} lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}
                        onChange={(e) => setEditing({ ...editing, subject: e.target.value })} />}
                      <TextArea label="متن پیش‌نویس تازه" requirement="required" error={hiddenError(editing.body)} rows={4} maxLength={channel === "sms" ? 500 : 4000} value={editing.body} readOnly={command.busy} lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}
                        onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                      <div className={styles.row}>
                        <Button disabled={command.busy || !editing.body.trim() || (channel !== "sms" && (!editing.subject.trim() || !!hiddenError(editing.subject))) || !!hiddenError(editing.body)} onClick={() => void attempt(() => onSaveDraft(t.templateKey, channel, t.locale, editing.body, editing.subject), () => { setSaid("پیش‌نویس ذخیره شد."); setEditing(null); setOpened(rowOf({ ...t, status: "draft" })); })}>ذخیره پیش‌نویس</Button>
                        <Button variant="ghost" onClick={() => leave(() => setEditing(null))}>انصراف</Button>
                      </div>
                    </>
                  ) : (
                    <div className={styles.row}>
                      {can("communications:templates_manage") ? <Button variant="secondary" onClick={() => leave(() => { setHistory(null); setEditing({ text: textOf(t), status: t.status, body: t.body, saved: t.body, subject: t.subject ?? "", savedSubject: t.subject ?? "" }); })}>ویرایش در پیش‌نویس</Button> : null}
                      {t.status === "draft" && can("communications:templates_publish") ? (
                        <Button disabled={command.busy || !publicationOpen || (!alone && (t.ownDraft || t.needsWriter))} onClick={() => setPublishing(textKey(t))}>انتشار</Button>
                      ) : null}
                      {t.status === "draft" && can("communications:templates_publish") && ((!alone && (t.ownDraft || t.needsWriter)) || !publicationOpen) ? <p className={styles.muted}>{!alone && t.ownDraft ? "این پیش‌نویس را خودتان نوشته‌اید." : !alone && t.needsWriter ? "متن آماده است: یک نفر آن را ذخیره می‌کند و شخص دیگری منتشر می‌کند." : "انتشار هنوز فعال نشده است."}</p> : null}
                      {onHistory && editing?.text !== textOf(t) ? <Button variant="ghost" onClick={() => void openHistory(t)}>تاریخچه</Button> : null}
                    </div>
                  )}
                  {publishing === textKey(t) ? (
                    <Confirm action="انتشار" keep="انصراف" busy={command.busy}
                      text={<>از این پس نسخهٔ {num(t.version)} فرستاده می‌شود:<br />{t.subject ? <><strong lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}>{t.subject}</strong><br /></> : null}<span className={styles.sent} lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}>{t.body}</span></>}
                      onConfirm={() => { setPublishing(null); void attempt(() => onPublish(t), () => { setSaid("متن منتشر شد."); setOpened(rowOf({ ...t, status: "active" })); }); }} onCancel={() => setPublishing(null)} />
                  ) : null}
                  {history?.key === textKey(t) && editing?.text !== textOf(t) ? (
                    history.versions === null ? <p className={styles.muted} role="status">در حال خواندن…</p> : (
                      <ul className={styles.stack} aria-label="تاریخچهٔ متن">
                        {history.versions.map((v) => (
                          <li key={v.version}>
                            <span className={styles.muted}>نسخه {num(v.version)} · {VERSION_STATES[v.status]}</span>
                            {v.subject ? <strong lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}>{v.subject}</strong> : null}
                            <p className={styles.sent} lang={LOCALES[t.locale].lang} dir={LOCALES[t.locale].dir}>{v.body}</p>
                            {onRestore && v.status === "retired" && can("communications:templates_manage") ? (
                              <Button variant="ghost" disabled={command.busy} onClick={() => void attempt(() => onRestore(t, v.version), () => { setHistory(null); setOpened(rowOf({ ...t, status: "draft" })); })}>بازگرداندن به پیش‌نویس</Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                </div>
              </Openable>
            ))}
          </div>
        </TabPanel>
      </div>
    </Gate>
  );
}

export function Routing({ can, groups, routes, onToggle }: { can: Can; groups: Group[]; routes: Route[]; onToggle: (route: Route) => Promise<unknown> }) {
  const manage = can("communications:channels_manage");
  const command = useCommand();
  return (
    <Gate allowed={can("communications:view")} permission="communications:view">
      <div className={styles.stack}>
        <h2 className={styles.heading}>مسیر هشدارها</h2>
        <p className={styles.muted}>اعلان درون پنل همیشه ثبت می‌شود. پیامک و ایمیل به گروه‌های انتخاب‌شده می‌رود؛ نبود گیرنده به‌صورت ارسال ناموفق نمایش داده می‌شود.</p>
        <CommandState busy={command.busy} unknown={command.unknown} refused={command.refused} />
        {((["sms", "email"] as const).filter((channel) => !routes.some((r) => r.eventType === "identity.malware_scan_disrupted" && r.channel === channel && r.reachable))).map((channel) => (
          <StatusBanner key={channel} tone="error">هشدار اسکنر بدافزار با {CHANNELS[channel]} گیرندهٔ تأییدشده و فعالی ندارد. عضو تأییدشده‌ای به گروهِ مسیر اضافه کنید.</StatusBanner>
        ))}
        {/* A recovery goes to those the incident addressed. A reminder goes to the recipients of the alert it repeats, so it has no route of its own. */}
        {Object.entries(EVENTS).filter(([eventType]) => (eventType.startsWith("config.") || eventType === "identity.malware_scan_disrupted") && eventType !== "config.sync_reminder" && eventType !== "config.sync_recovered" && !eventType.startsWith("config.sync_blocked.")).map(([eventType, label]) => (
          <Panel key={eventType} title={label}>
            {(["sms", "email"] as const).map((channel) => (
              <fieldset key={channel} className={styles.channel}>
                <legend>{CHANNELS[channel]}</legend>
                {groups.map((g) => {
                  const on = routes.some((r) => r.eventType === eventType && r.channel === channel && r.groupId === g.groupId);
                  return (
                    <label key={g.groupId} className={styles.check}>
                      <input type="checkbox" checked={on} disabled={!manage || command.busy} onChange={() => void command.run(() => onToggle({ eventType, groupId: g.groupId, channel }))} />
                      {g.name}
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </Panel>
        ))}
      </div>
    </Gate>
  );
}
