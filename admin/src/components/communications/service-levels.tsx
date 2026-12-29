/** Working calendar, response targets, categories and escalation: draft, then a second operator publishes. */
import { useRef, useState, type FormEvent } from "react";
import {
  DAY_KEYS, PRIORITY_KEYS, readCategory, readPolicyForm, toForm,
  type Category, type PolicyErrors, type PolicyForm, type Priority, type SupportPolicy,
} from "../../lib/support-policy-form";
import { Button } from "../ui/Button";
import { SelectInput, TextArea, TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { CommandState, Gate, num, useCommand, type Can } from "./kit";
import type { Group } from "./settings";
import styles from "./comms.module.css";

export const PRIORITY: Record<Priority, string> = { critical: "بحرانی", high: "بالا", normal: "عادی", low: "کم" };
export { PRIORITY_KEYS, type Category, type Priority, type SupportPolicy };
export type PolicyVersion = { version: number; own: boolean; document: SupportPolicy };

// Saturday first, as the Iranian week runs; the keys are the service's (0 is Sunday).
const DAY_NAMES: Record<string, string> = { "6": "شنبه", "0": "یکشنبه", "1": "دوشنبه", "2": "سه‌شنبه", "3": "چهارشنبه", "4": "پنج‌شنبه", "5": "جمعه" };

export function ServiceLevels({ can, active, draft, initial, groups, onSave, onPublish }: {
  can: Can; active: PolicyVersion | null; draft: PolicyVersion | null;
  /** The starting text of a first draft: the approved first-response defaults and no resolution target. */
  initial: SupportPolicy; groups: Group[];
  onSave: (document: SupportPolicy, expectedVersion: number) => Promise<unknown>;
  onPublish: (version: number) => Promise<unknown>;
}) {
  const [form, setForm] = useState<PolicyForm>(() => toForm((draft ?? active)?.document ?? initial));
  const [category, setCategory] = useState({ key: "", nameFa: "", nameEn: "" });
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<PolicyErrors>({});
  const [categoryErrors, setCategoryErrors] = useState<PolicyErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const command = useCommand();
  const change = (next: Partial<PolicyForm>) => { setForm({ ...form, ...next }); setDirty(true); };
  const target = (k: Priority, next: Partial<PolicyForm["targets"][Priority]>) =>
    change({ targets: { ...form.targets, [k]: { ...form.targets[k], ...next } } });

  function save(event: FormEvent) {
    event.preventDefault();
    const read = readPolicyForm(form);
    setErrors(read.errors ?? {});
    if (!read.policy) {
      // After the errors are rendered: focus goes to the first invalid field.
      setTimeout(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    void command.run(() => onSave(read.policy, draft?.version ?? 0), () => setDirty(false));
  }
  function addCategory() {
    const read = readCategory(category, form.categories);
    setCategoryErrors(read.errors ?? {});
    if (!read.category) return;
    change({ categories: [...form.categories, read.category] });
    setCategory({ key: "", nameFa: "", nameEn: "" });
  }

  const chosen = groups.find((g) => g.groupId === form.groupId);
  const shown = dirty
    ? "فرم تغییر ذخیره‌نشده دارد؛ هنوز بخشی از هیچ نسخه‌ای نیست."
    : draft
      ? `فرم، پیش‌نویس نسخهٔ ${num(draft.version)} را نشان می‌دهد؛ تا انتشار اثری ندارد.`
      : active
        ? `فرم، نسخهٔ فعال ${num(active.version)} را نشان می‌دهد.`
        : "فرم مقادیر آغازین را نشان می‌دهد و ذخیره نشده است.";

  return (
    <Gate allowed={can("support:manage")} permission="support:manage">
      <form ref={formRef} className={styles.stack} onSubmit={save} noValidate>
        <CommandState busy={command.busy} unknown={command.unknown} refused={command.refused} hasText />
        <StatusBanner tone={active ? "info" : "warning"}>
          {active
            ? `نسخهٔ ${num(active.version)} فعال است. تغییر تنها بر تیکت‌های تازه اثر دارد.`
            : "هنوز نسخه‌ای منتشر نشده؛ برای تیکت‌ها زمان پاسخ محاسبه نمی‌شود."}
        </StatusBanner>
        <p className={styles.muted} data-policy-source>{shown}</p>
        {Object.keys(errors).length ? <StatusBanner tone="error">ذخیره نشد؛ خانه‌های مشخص‌شده را اصلاح کنید.</StatusBanner> : null}
        <Panel title="تقویم کاری">
          <p className={styles.muted}>هر روز به‌صورت <bdi dir="ltr">09:00-17:00</bdi>؛ چند بازه با ویرگول. خانهٔ خالی یعنی تعطیل.</p>
          <div className={styles.row}>
            {DAY_KEYS.map((d) => (
              <TextInput key={d} label={DAY_NAMES[d]} ltr value={form.week[d]} error={errors[`week.${d}`]} onChange={(e) => change({ week: { ...form.week, [d]: e.target.value } })} />
            ))}
          </div>
          {errors.week ? <p className={styles.muted} role="alert">{errors.week}</p> : null}
          <TextInput label="منطقهٔ زمانی" ltr value={form.timezone} error={errors.timezone} onChange={(e) => change({ timezone: e.target.value })} />
          <TextArea label="تعطیلات (هر خط یک تاریخ میلادی)" hint={"قالب سال-ماه-روز، مانند \u20662027-03-21\u2069"} dir="ltr" rows={4} value={form.holidays} error={errors.holidays} onChange={(e) => change({ holidays: e.target.value })} />
        </Panel>
        <Panel title="زمان پاسخ و رفع (دقیقه)">
          <p className={styles.muted}>«ساعت کاری» بیرون از تقویم متوقف می‌شود؛ مورد بحرانی هم تا گشایش بعدی منتظر می‌ماند. «شبانه‌روزی» فقط با انتخاب صریح است و تعهد حضور دائمی می‌سازد.</p>
          {PRIORITY_KEYS.map((k) => (
            <fieldset key={k} className={styles.channel}>
              <legend>{PRIORITY[k]}</legend>
              <div className={styles.row}>
                <TextInput label="اولین پاسخ" ltr inputMode="numeric" value={form.targets[k].first} error={errors[`first.${k}`]} onChange={(e) => target(k, { first: e.target.value })} />
                <TextInput label="رفع" requirement="optional" ltr inputMode="numeric" value={form.targets[k].resolution} error={errors[`resolution.${k}`]} onChange={(e) => target(k, { resolution: e.target.value })} />
                <SelectInput label="شمارش زمان" value={form.targets[k].clock} onChange={(e) => target(k, { clock: e.target.value as "business" | "elapsed" })}>
                  <option value="business">ساعت کاری</option>
                  <option value="elapsed">شبانه‌روزی</option>
                </SelectInput>
              </div>
            </fieldset>
          ))}
        </Panel>
        <Panel title="دسته‌ها">
          {form.categories.map((c) => (
            <label key={c.key} className={styles.check}>
              <input type="checkbox" checked={c.active} onChange={() => change({ categories: form.categories.map((x) => (x.key === c.key ? { ...x, active: !x.active } : x)) })} />
              {c.nameFa} <bdi dir="ltr">({c.key})</bdi>
            </label>
          ))}
          <div className={styles.row}>
            <TextInput label="شناسهٔ دسته" ltr value={category.key} error={categoryErrors.key} onChange={(e) => setCategory({ ...category, key: e.target.value })} />
            <TextInput label="نام فارسی" value={category.nameFa} error={categoryErrors.nameFa} onChange={(e) => setCategory({ ...category, nameFa: e.target.value })} />
            <TextInput label="نام انگلیسی" ltr value={category.nameEn} error={categoryErrors.nameEn} onChange={(e) => setCategory({ ...category, nameEn: e.target.value })} />
            <Button variant="secondary" onClick={addCategory}>افزودن دسته</Button>
          </div>
        </Panel>
        <Panel title="تشدید">
          <div className={styles.row}>
            <TextInput label="آستانهٔ نزدیک به سررسید (درصد)" ltr inputMode="numeric" value={form.atPercent} error={errors.atPercent} onChange={(e) => change({ atPercent: e.target.value })} />
            <SelectInput label="گروه تشدید" value={form.groupId} onChange={(e) => change({ groupId: e.target.value })}
              hint={form.groupId && (!chosen || chosen.active === false) ? "این گروه در دسترس نیست؛ انتشار با آن رد می‌شود." : undefined}>
              <option value="">بدون گروه</option>
              {groups.map((g) => (
                <option key={g.groupId} value={g.groupId} disabled={g.active === false && g.groupId !== form.groupId}>
                  {g.active === false ? `${g.name} (غیرفعال)` : g.name}
                </option>
              ))}
              {form.groupId && !chosen ? <option value={form.groupId}>گروه ناشناخته</option> : null}
            </SelectInput>
          </div>
          <p className={styles.muted}>عضویت در گروه هیچ مجوزی نمی‌دهد. ارسال پیام تشدید هنوز فعال نیست.</p>
        </Panel>
        <div className={styles.row}>
          <Button type="submit" disabled={command.busy}>ذخیرهٔ پیش‌نویس</Button>
          {draft ? (
            <Button variant="secondary" disabled={command.busy || dirty || draft.own} onClick={() => void command.run(() => onPublish(draft.version))}>
              انتشار نسخهٔ {num(draft.version)}
            </Button>
          ) : null}
        </div>
        {draft?.own ? <p className={styles.muted}>پیش‌نویس خودتان را کاربر دیگری باید منتشر کند.</p> : null}
      </form>
    </Gate>
  );
}
