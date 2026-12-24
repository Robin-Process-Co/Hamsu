/** Working calendar, response targets, categories and escalation: draft, then a second operator publishes. */
import { useState, type FormEvent } from "react";
import { Button } from "../ui/Button";
import { SelectInput, TextArea, TextInput } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { CommandState, Gate, num, useCommand, type Can } from "./kit";
import type { Group } from "./settings";
import styles from "./comms.module.css";

export const PRIORITY = { critical: "بحرانی", high: "بالا", normal: "عادی", low: "کم" } as const;
export type Priority = keyof typeof PRIORITY;
export const PRIORITY_KEYS = Object.keys(PRIORITY) as Priority[];

export type Category = { key: string; nameFa: string; nameEn: string; active: boolean };
export type SupportPolicy = {
  timezone: string; week: Record<string, [string, string][]>; holidays: string[];
  targets: Record<Priority, { firstResponseMinutes: number; resolutionMinutes: number | null; clock: "business" | "elapsed" }>;
  categories: Category[]; escalation: { atPercent: number; groupId: string | null };
};
export type PolicyVersion = { version: number; own: boolean; document: SupportPolicy };

// Saturday first, as the Iranian week runs; the keys are the service's (0 is Sunday).
const DAYS: [string, string][] = [["6", "شنبه"], ["0", "یکشنبه"], ["1", "دوشنبه"], ["2", "سه‌شنبه"], ["3", "چهارشنبه"], ["4", "پنج‌شنبه"], ["5", "جمعه"]];

type Form = {
  timezone: string; week: Record<string, string>; holidays: string;
  targets: Record<Priority, { first: string; resolution: string; clock: "business" | "elapsed" }>;
  categories: Category[]; atPercent: string; groupId: string;
};

const toForm = (p: SupportPolicy): Form => ({
  timezone: p.timezone,
  week: Object.fromEntries(DAYS.map(([d]) => [d, (p.week[d] ?? []).map((i) => i.join("-")).join(", ")])),
  holidays: p.holidays.join("\n"),
  targets: Object.fromEntries(PRIORITY_KEYS.map((k) => [k, {
    first: String(p.targets[k].firstResponseMinutes),
    resolution: p.targets[k].resolutionMinutes === null ? "" : String(p.targets[k].resolutionMinutes),
    clock: p.targets[k].clock,
  }])) as Form["targets"],
  categories: p.categories, atPercent: String(p.escalation.atPercent), groupId: p.escalation.groupId ?? "",
});

/** The service validates the policy; the form only changes its shape. */
const toPolicy = (f: Form): SupportPolicy => ({
  timezone: f.timezone.trim(),
  week: Object.fromEntries(Object.entries(f.week).filter(([, v]) => v.trim())
    .map(([d, v]) => [d, v.split(/[,،]/).map((i) => i.trim().split("-").map((t) => t.trim()) as [string, string])])),
  holidays: f.holidays.split(/\s+/).filter(Boolean),
  targets: Object.fromEntries(PRIORITY_KEYS.map((k) => [k, {
    firstResponseMinutes: Number(f.targets[k].first),
    resolutionMinutes: f.targets[k].resolution.trim() ? Number(f.targets[k].resolution) : null,
    clock: f.targets[k].clock,
  }])) as SupportPolicy["targets"],
  categories: f.categories,
  escalation: { atPercent: Number(f.atPercent), groupId: f.groupId || null },
});

export function ServiceLevels({ can, active, draft, initial, groups, onSave, onPublish }: {
  can: Can; active: PolicyVersion | null; draft: PolicyVersion | null;
  /** The starting text of a first draft: the approved first-response defaults and no resolution target. */
  initial: SupportPolicy; groups: Group[];
  onSave: (document: SupportPolicy, expectedVersion: number) => Promise<unknown>;
  onPublish: (version: number) => Promise<unknown>;
}) {
  const [form, setForm] = useState<Form>(() => toForm((draft ?? active)?.document ?? initial));
  const [category, setCategory] = useState({ key: "", nameFa: "", nameEn: "" });
  const [dirty, setDirty] = useState(false);
  const command = useCommand();
  const change = (next: Partial<Form>) => { setForm({ ...form, ...next }); setDirty(true); };
  const target = (k: Priority, next: Partial<Form["targets"][Priority]>) =>
    change({ targets: { ...form.targets, [k]: { ...form.targets[k], ...next } } });

  function save(event: FormEvent) {
    event.preventDefault();
    void command.run(() => onSave(toPolicy(form), draft?.version ?? 0), () => setDirty(false));
  }
  function addCategory() {
    if (!category.key.trim() || !category.nameFa.trim() || !category.nameEn.trim()) return;
    change({ categories: [...form.categories.filter((c) => c.key !== category.key.trim()), { key: category.key.trim(), nameFa: category.nameFa.trim(), nameEn: category.nameEn.trim(), active: true }] });
    setCategory({ key: "", nameFa: "", nameEn: "" });
  }

  return (
    <Gate allowed={can("support:manage")} permission="support:manage">
      <form className={styles.stack} onSubmit={save} noValidate>
        <CommandState busy={command.busy} unknown={command.unknown} hasText />
        <StatusBanner tone={active ? "info" : "warning"}>
          {active
            ? `نسخهٔ ${num(active.version)} فعال است. تغییر تنها بر تیکت‌های تازه اثر دارد.`
            : "هنوز نسخه‌ای منتشر نشده؛ برای تیکت‌ها زمان پاسخ محاسبه نمی‌شود."}
        </StatusBanner>
        <Panel title="تقویم کاری">
          <p className={styles.muted}>هر روز به‌صورت <bdi dir="ltr">09:00-17:00</bdi>؛ چند بازه با ویرگول. خانهٔ خالی یعنی تعطیل.</p>
          <div className={styles.row}>
            {DAYS.map(([d, name]) => (
              <TextInput key={d} label={name} ltr value={form.week[d]} onChange={(e) => change({ week: { ...form.week, [d]: e.target.value } })} />
            ))}
          </div>
          <TextInput label="منطقهٔ زمانی" ltr value={form.timezone} onChange={(e) => change({ timezone: e.target.value })} />
          <TextArea label="تعطیلات (هر خط یک تاریخ میلادی، مانند 2027-03-21)" rows={4} value={form.holidays} onChange={(e) => change({ holidays: e.target.value })} />
        </Panel>
        <Panel title="زمان پاسخ و رفع (دقیقه)">
          <p className={styles.muted}>«ساعت کاری» بیرون از تقویم متوقف می‌شود؛ مورد بحرانی هم تا گشایش بعدی منتظر می‌ماند. «شبانه‌روزی» فقط با انتخاب صریح است و تعهد حضور دائمی می‌سازد.</p>
          {PRIORITY_KEYS.map((k) => (
            <fieldset key={k} className={styles.channel}>
              <legend>{PRIORITY[k]}</legend>
              <div className={styles.row}>
                <TextInput label={`اولین پاسخ ${PRIORITY[k]}`} ltr inputMode="numeric" value={form.targets[k].first} onChange={(e) => target(k, { first: e.target.value })} />
                <TextInput label={`رفع ${PRIORITY[k]}`} requirement="optional" ltr inputMode="numeric" value={form.targets[k].resolution} onChange={(e) => target(k, { resolution: e.target.value })} />
                <SelectInput label={`شمارش زمان ${PRIORITY[k]}`} value={form.targets[k].clock} onChange={(e) => target(k, { clock: e.target.value as "business" | "elapsed" })}>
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
            <TextInput label="شناسهٔ دسته" ltr value={category.key} onChange={(e) => setCategory({ ...category, key: e.target.value })} />
            <TextInput label="نام فارسی" value={category.nameFa} onChange={(e) => setCategory({ ...category, nameFa: e.target.value })} />
            <TextInput label="نام انگلیسی" ltr value={category.nameEn} onChange={(e) => setCategory({ ...category, nameEn: e.target.value })} />
            <Button variant="secondary" onClick={addCategory}>افزودن دسته</Button>
          </div>
        </Panel>
        <Panel title="تشدید">
          <div className={styles.row}>
            <TextInput label="آستانهٔ نزدیک به سررسید (درصد)" ltr inputMode="numeric" value={form.atPercent} onChange={(e) => change({ atPercent: e.target.value })} />
            <SelectInput label="گروه تشدید" value={form.groupId} onChange={(e) => change({ groupId: e.target.value })}>
              <option value="">بدون گروه</option>
              {groups.filter((g) => g.active !== false).map((g) => <option key={g.groupId} value={g.groupId}>{g.name}</option>)}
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
