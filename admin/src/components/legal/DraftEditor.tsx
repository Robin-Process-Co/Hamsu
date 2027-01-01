import { useEffect, useRef, useState } from "react";
import {
  LANGUAGES, LANGUAGE_LABELS, NOTE_LIMIT, faNumber, isConsentKind, missingParts, saveBody, saveProblem, sectionsDiffer, toContent,
  type DraftForm, type Language, type LegalKind, type SectionForm,
} from "../../lib/legal-document-view";
import { usePageTab } from "../../lib/use-page-tab";
import { CheckField } from "../marketplace/CatalogControls";
import { Button } from "../ui/Button";
import { DateField } from "../ui/DateField";
import { TextArea, TextInput } from "../ui/Field";
import { Openable, RecordSection } from "../ui/Record";
import records from "../ui/Records.module.css";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";
import { TabPanel, Tabs } from "../ui/Tabs";
import styles from "./legal.module.css";
import { useLegalCommand } from "./use-legal";

/** The sections of one language. One is open at a time, so a long text stays a short list. */
function Sections(props: { language: Language; sections: SectionForm[]; onChange: (sections: SectionForm[]) => void }) {
  const { language, sections, onChange } = props;
  const [open, setOpen] = useState<number | null>(null);
  const [removed, setRemoved] = useState<{ section: SectionForm; at: number } | null>(null);
  const direction = { dir: language === "fa" ? "rtl" : "ltr", lang: language } as const;
  const nextId = () => Math.max(0, removed?.section.id ?? 0, ...sections.map((section) => section.id)) + 1;
  const change = (id: number, part: Partial<SectionForm>) => onChange(sections.map((section) => (section.id === id ? { ...section, ...part } : section)));
  function move(at: number, to: number) {
    const next = [...sections];
    next.splice(to, 0, ...next.splice(at, 1));
    onChange(next);
  }
  return (
    <div className={styles.fields}>
      {removed ? (
        <StatusBanner tone="info">
          بخش «<bdi>{removed.section.title || "بدون عنوان"}</bdi>» حذف شد.{" "}
          <Button variant="ghost" onClick={() => {
            onChange([...sections.slice(0, removed.at), removed.section, ...sections.slice(removed.at)]);
            setRemoved(null);
          }}>بازگرداندن</Button>
        </StatusBanner>
      ) : null}
      {sections.length === 0 ? <p>هنوز بخشی نوشته نشده است.</p> : (
        <div>
          {sections.map((section, at) => (
            <Openable
              key={section.id}
              name={<>{faNumber(at + 1)}. <bdi {...direction}>{section.title || "بخش بدون عنوان"}</bdi></>}
              state={section.title.trim() && section.body.trim() ? undefined : <Status tone="wait">ناقص</Status>}
              open={open === section.id}
              onToggle={(on) => setOpen((current) => (on ? section.id : current === section.id ? null : current))}
            >
              <div className={styles.fields}>
                <TextInput label="عنوان بخش" value={section.title} {...direction} onChange={(event) => change(section.id, { title: event.target.value })} />
                <TextArea label="نوشتهٔ بخش" hint="برای بند تازه یک خط خالی بگذارید." rows={10} value={section.body} {...direction}
                  onChange={(event) => change(section.id, { body: event.target.value })} />
                <div className={records.confirm}>
                  <Button variant="secondary" disabled={at === 0} onClick={() => move(at, at - 1)}>یک جا بالاتر</Button>
                  <Button variant="secondary" disabled={at === sections.length - 1} onClick={() => move(at, at + 1)}>یک جا پایین‌تر</Button>
                  <Button variant="ghost" onClick={() => {
                    setRemoved({ section, at });
                    onChange(sections.filter((other) => other.id !== section.id));
                  }}>حذف بخش</Button>
                </div>
              </div>
            </Openable>
          ))}
        </div>
      )}
      <div>
        <Button variant="secondary" onClick={() => {
          const id = nextId();
          onChange([...sections, { id, title: "", body: "" }]);
          setOpen(id);
        }}>افزودن بخش {LANGUAGE_LABELS[language]}</Button>
      </div>
    </div>
  );
}

/**
 * Writes one draft. The typed text belongs to the page, so another tab of it keeps the text. `blocked` holds the reason
 * why saving is not possible now: the draft on the server is no longer the one that was opened.
 */
export function DraftEditor(props: {
  kind: LegalKind; draftId: string | null; base: number; form: DraftForm; first: boolean; submitted: boolean; blocked: boolean;
  onChange: (form: DraftForm) => void; onSaved: () => void; onCancel: () => void; onSend: () => void; onStale: () => void;
}) {
  const { kind, form, onChange } = props;
  const [shown, setShown] = usePageTab(LANGUAGES, "fa", "group");
  const { busy, error, send } = useLegalCommand(props);
  const [problem, setProblem] = useState<ReturnType<typeof saveProblem>>(null);
  const start = useRef<HTMLParagraphElement>(null);
  useEffect(() => start.current?.focus(), []);
  const { text } = form;
  const content = toContent(text);
  const missing = missingParts(content);

  async function save() {
    const found = saveProblem(form);
    setProblem(found);
    if (found) {
      if (found.field === "changeNote") document.getElementById("legal-note")?.focus();
      if (found.field === "validFrom") document.getElementById("legal-day")?.focus();
      return;
    }
    if (await send("save", saveBody(kind, props.draftId, props.base, form))) props.onSaved();
  }

  return (
    <div className={styles.stack}>
      <p ref={start} tabIndex={-1} className={styles.question}>
        {props.submitted
          ? "این پیش‌نویس در انتظار تصمیم است. اگر تغییری ذخیره کنید، از انتظار بیرون می‌آید و باید دوباره ارسال شود."
          : "تا انتشار، فقط همکاران دارای مجوز این متن را می‌بینند. می‌توانید آن را ناقص ذخیره کنید."}
      </p>
      <RecordSection title="متن">
        <Tabs
          items={LANGUAGES.map((language) => ({
            id: language, label: LANGUAGE_LABELS[language],
            attention: missing.some((part) => part.includes(LANGUAGE_LABELS[language])) ? "ناقص" : undefined,
          }))}
          value={shown}
          onChange={setShown}
          label="زبان متن"
          idBase="legal-edit"
        />
        {LANGUAGES.map((language) => (
          <TabPanel key={language} idBase="legal-edit" id={language} active={shown === language}>
            {"textFa" in text ? (
              <div className={styles.fields}>
                <TextArea label={`متن ${LANGUAGE_LABELS[language]}`} rows={10} dir={language === "fa" ? "rtl" : "ltr"} lang={language}
                  value={language === "fa" ? text.textFa : text.textEn}
                  onChange={(event) => onChange({ ...form, text: { ...text, [language === "fa" ? "textFa" : "textEn"]: event.target.value } })} />
                <TextArea label={`جملهٔ کنار کادر پذیرش، ${LANGUAGE_LABELS[language]}`} rows={2} dir={language === "fa" ? "rtl" : "ltr"} lang={language}
                  value={language === "fa" ? text.checkboxFa : text.checkboxEn}
                  onChange={(event) => onChange({ ...form, text: { ...text, [language === "fa" ? "checkboxFa" : "checkboxEn"]: event.target.value } })} />
              </div>
            ) : (
              <Sections language={language} sections={text[language]} onChange={(sections) => onChange({ ...form, text: { ...text, [language]: sections } })} />
            )}
          </TabPanel>
        ))}
        {sectionsDiffer(content) ? <StatusBanner tone="warning">تعداد بخش‌های فارسی و انگلیسی یکی نیست. بررسی کنید چیزی جا نمانده باشد.</StatusBanner> : null}
      </RecordSection>
      <RecordSection title="شروع و پذیرش">
        <DateField
          id="legal-day"
          label="روز شروع"
          value={form.validFrom}
          hint="متن از ابتدای این روز به وقت تهران شروع می‌شود. تا پیش از ارسال می‌تواند خالی بماند."
          error={problem?.field === "validFrom" ? problem.message : null}
          onChange={(validFrom) => { setProblem(null); onChange({ ...form, validFrom }); }}
        />
        {isConsentKind(kind) ? <p>هر نسخهٔ تازهٔ این متن دوباره از کاربر پرسیده می‌شود.</p>
          : props.first ? <p>این نخستین نسخه است و همهٔ کاربران باید آن را بپذیرند.</p> : (
            <>
              <CheckField label="همهٔ کاربران باید این نسخه را دوباره بپذیرند" checked={form.requiresAcceptance} onChange={(on) => onChange({ ...form, requiresAcceptance: on })} />
              {form.requiresAcceptance ? null : <p>فقط برای اصلاح نگارشی مناسب است. پذیرش‌های قبلی برای این نسخه هم معتبر می‌ماند.</p>}
            </>
          )}
      </RecordSection>
      <TextArea
        id="legal-note"
        label="چه چیزی تغییر کرد؟"
        hint="همکاران این یادداشت را در سابقه می‌بینند."
        requirement="required"
        rows={2}
        maxLength={NOTE_LIMIT}
        value={form.changeNote}
        error={problem?.field === "changeNote" ? problem.message : null}
        onChange={(event) => { setProblem(null); onChange({ ...form, changeNote: event.target.value }); }}
      />
      {problem?.field === "text" ? <StatusBanner tone="error">{problem.message}</StatusBanner> : null}
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div className={records.confirm}>
        <Button variant="primary" disabled={busy || props.blocked} aria-busy={busy} onClick={() => void save()}>ذخیرهٔ پیش‌نویس</Button>
        <Button variant="ghost" disabled={busy} onClick={props.onCancel}>بستن ویرایش</Button>
      </div>
    </div>
  );
}
