import { useEffect, useRef, useState } from "react";
import { sendAdminCommand, useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import {
  EMPTY_RULE, EVIDENCE_API, EVIDENCE_PAGE, EVIDENCE_WORDS, evidenceError, NOTE_LIMIT, parsePolicy, ruleForm, versionName, versionProblem, type EvidenceRule,
} from "../../lib/evidence-policy-view";
import { useAdminRead } from "../../lib/use-admin-read";
import { SIGNED_OUT_NOTE } from "../RequestLists";
import styles from "../legal/legal.module.css";
import { Button } from "../ui/Button";
import { TextArea } from "../ui/Field";
import records from "../ui/Records.module.css";
import { Group, SheetBody } from "../ui/Sheet";
import { StatusBanner } from "../ui/StatusBanner";
import { EvidenceRuleForm, EvidenceRules } from "./EvidenceRules";

/**
 * `from` is the version whose rules the draft began with, and never changes. `base` is the newest version the operator
 * knows of: a version that somebody prepares meanwhile is never passed over silently.
 */
type Draft = { from: number; base: number; start: readonly EvidenceRule[]; rules: readonly EvidenceRule[] };
const NEW = -1;

/** The next version, written from the rules of the newest one. It is sent whole, and has no effect before its approval. */
export function EvidenceDraft(props: { newest: number; reload: () => void; onEdited: (edited: boolean) => void; onSend: () => void; onPrepared: () => void }) {
  const { newest, onEdited } = props;
  const { data: from, failed, load } = useAdminRead(newest > 0 ? `${EVIDENCE_API}/${newest}` : null, parsePolicy, EVIDENCE_WORDS);
  const [typed, setTyped] = useState<Draft | null>(null);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const signedOut = useCommandHold().phase === "signed_out";

  const edited = editing !== null || note !== "" || (typed !== null && JSON.stringify(typed.rules) !== JSON.stringify(typed.start));
  const read: readonly EvidenceRule[] | null = newest === 0 ? [] : from?.version === newest ? from.rules : null;
  const draft: Draft | null = edited && typed ? typed : read && { from: newest, base: newest, start: read, rules: read };
  useKeepsTypedText(edited);
  useEffect(() => onEdited(edited), [onEdited, edited]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  if (!draft) {
    return (
      <SheetBody>
        {failed ? (
          <div className={styles.fields}>
            <StatusBanner tone="error">{failed} بدون قاعده‌های {versionName(newest)} پیش‌نویس تازه‌ای شروع نمی‌شود.</StatusBanner>
            <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
          </div>
        ) : <p role="status">در حال بارگذاری…</p>}
      </SheetBody>
    );
  }
  const { from: began, base, rules } = draft;
  const overtaken = base !== newest;
  // Going on with the own draft does not bring the colleague's changes into it, so this stays in sight until it is sent.
  const missing = began === newest ? null : newest - began === 1 ? versionName(newest) : `${versionName(began + 1)} تا ${versionName(newest)}`;
  // Sent before, with a result that was never learned: then it is the operator's own version.
  const own = newest - began === 1 && from?.version === newest && from.isAuthor;
  const problem = checked ? versionProblem(rules, note) : null;
  const locked = asking || busy;

  function change(next: readonly EvidenceRule[]) {
    setTyped({ ...draft!, rules: next });
    setEditing(null);
    setChecked(false);
    // The button or the form that was used is gone; the keyboard goes on from the list.
    heading.current?.focus();
  }
  function open(at: number) {
    setTyped(draft);
    setEditing(at);
  }
  function ask() {
    setChecked(true);
    setError(null);
    if (versionProblem(rules, note) === null) setAsking(true);
  }
  async function send() {
    setBusy(true);
    props.onSend();
    const reply = await sendAdminCommand(`${EVIDENCE_API}/prepare`, { basedOn: base, rules, changeNote: note.trim() });
    setBusy(false);
    setAsking(false);
    if (reply.kind === "ok") {
      setTyped(null);
      setNote("");
      setChecked(false);
      props.onPrepared();
      return;
    }
    if (reply.kind !== "refused") return setError(reply.message || null);
    setError(reply.message ?? evidenceError(reply.code, reply.status));
    if (reply.code === "EVIDENCE_POLICY_CHANGED") props.reload();
  }

  return (
    <div data-evidence-draft={base}>
      {signedOut ? <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody> : (
        <Group title="قاعده‌های پذیرش مدرک">
          <div className={styles.fields}>
            <p ref={heading} tabIndex={-1} className={styles.question}>
              {began > 0 ? `این پیش‌نویس از قاعده‌های ${versionName(began)} شروع شده است.` : missing ? "این پیش‌نویس بدون نسخهٔ پیشین شروع شده است." : "هنوز نسخه‌ای نیست و این نخستین نسخه است."}
              {" "}{rules.length === 0 ? "هنوز قاعده‌ای ندارد." : `اکنون ${rules.length.toLocaleString("fa-IR")} قاعده دارد.`}
            </p>
            {missing ? (
              <>
                <StatusBanner tone="warning">پس از شروع این پیش‌نویس، {missing} {own ? "به نام خودتان ثبت شده است. پیش از ثبت دوباره آن را ببینید؛ شاید همان ثبت پیشین شما باشد." : "تهیه شده است. تغییرهای آن در پیش‌نویس شما نیست."}</StatusBanner>
                <div className={records.confirm}>
                  <a href={`${EVIDENCE_PAGE}/${newest}`} target="_blank" rel="noopener">دیدن {versionName(newest)} در پنجرهٔ تازه</a>
                  {overtaken ? <Button variant="secondary" disabled={locked} onClick={() => { setTyped({ ...draft, base: newest }); setError(null); heading.current?.focus(); }}>ادامه با پیش‌نویس خودم</Button> : null}
                </div>
              </>
            ) : null}
            {editing === null ? <div><Button variant="secondary" disabled={locked} onClick={() => open(NEW)}>افزودن قاعده</Button></div> : null}
            {problem?.at === "rules" ? <StatusBanner tone="error">{problem.text}</StatusBanner> : null}
          </div>
        </Group>
      )}
      {editing !== null ? (
        <SheetBody>
          <EvidenceRuleForm key={editing} title={editing === NEW ? "قاعدهٔ تازه" : "ویرایش قاعده"} start={editing === NEW ? EMPTY_RULE : ruleForm(rules[editing])}
            others={rules.filter((_rule, at) => at !== editing)} onCancel={() => { setEditing(null); heading.current?.focus(); }}
            onDone={(rule) => change(editing === NEW ? [rule, ...rules] : rules.map((old, at) => (at === editing ? rule : old)))} />
        </SheetBody>
      ) : null}
      {!signedOut && rules.length > 0 ? (
        <SheetBody>
          <EvidenceRules rules={rules} label="قاعده‌های پیش‌نویس"
            actions={{ disabled: locked || editing !== null, onEdit: open, onRemove: (at) => change(rules.filter((_rule, other) => other !== at)) }} />
        </SheetBody>
      ) : null}
      <Group title="ثبت نسخه">
        <div className={styles.fields}>
          <TextArea label="شرح تغییر" requirement="required" rows={3} maxLength={NOTE_LIMIT} value={note} disabled={locked} error={problem?.at === "note" ? problem.text : undefined}
            hint="چه چیزی عوض می‌شود و چرا. نام یا اطلاعات هیچ شخصی را ننویسید." onChange={(event) => { if (!edited) setTyped(draft); setNote(event.target.value); setChecked(false); }} />
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
          {editing !== null ? <p>پیش از ثبت نسخه، قاعدهٔ باز را در پیش‌نویس بگذارید یا انصراف دهید.</p> : null}
          {asking ? (
            <div role="group" aria-label="ثبت نسخهٔ تازه">
              <p ref={question} tabIndex={-1} className={styles.question}>
                <strong>{versionName(base + 1)} با {rules.length.toLocaleString("fa-IR")} قاعده ثبت شود؟</strong> نسخه پس از ثبت ویرایش نمی‌شود؛ اصلاح آن نسخهٔ بعدی است. تا تأیید نشود هیچ اثری ندارد.{own ? ` ${missing} هم به نام خودتان ثبت شده است.` : missing ? ` تغییرهای ${missing} در آن نیست.` : ""}
              </p>
              <div className={records.confirm}>
                <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
                <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send()}>نسخه ثبت شود</Button>
              </div>
            </div>
          ) : <div><Button variant="primary" disabled={editing !== null || overtaken || signedOut} onClick={ask}>ثبت نسخه</Button></div>}
        </div>
      </Group>
    </div>
  );
}
