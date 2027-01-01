/** Support inbox, assignment, conversation and counts. */
import { useEffect, useRef, useState } from "react";
import { usePageTab, useUnsavedChangesGuard } from "../../lib/use-page-tab";
import { Button } from "../ui/Button";
import { SelectInput, TextArea } from "../ui/Field";
import { Panel } from "../ui/Panel";
import { StatusBanner } from "../ui/StatusBanner";
import { TabPanel, Tabs } from "../ui/Tabs";
import { PRIORITY, PRIORITY_KEYS, type Category, type Priority } from "./service-levels";
import { Confirm, DataTable, Gate, Tag, num, when, type Can, type Tone } from "./kit";
import styles from "./comms.module.css";

export type TicketStatus = "new" | "in_progress" | "waiting_for_customer" | "resolved" | "closed";
export type Ticket = {
  id: string; reference: string; subject: string; status: TicketStatus; assigneeId: string | null; updatedAt: string;
  unread?: number; assignments?: { at: string; assigneeId: string }[];
  priority?: Priority; category?: string | null;
  firstResponse?: Target | null; resolution?: Target | null;
  escalations?: { target: "first_response" | "resolution"; level: "approaching" | "breached"; recordedAt: string; notification: "not_enabled" | "pending" | "delivered" | "failed" | "accepted" | "unknown" | "cancelled" }[];
  messages: { seq: number; from: "customer" | "operator"; internal: boolean; body: string; createdAt: string }[];
};
export type Operator = { id: string; name: string };
export type Target = { dueAt: string; state: "met" | "on_track" | "at_risk" | "breached" };

const TARGET_STATE: Record<Target["state"], [string, Tone]> = {
  met: ["انجام شد", "good"], on_track: ["در مهلت", "plain"], at_risk: ["نزدیک سررسید", "warn"], breached: ["گذشته از مهلت", "bad"],
};
const ESCALATION_TARGET = { first_response: "اولین پاسخ", resolution: "رفع" } as const;
const ESCALATION_LEVEL = { approaching: "نزدیک سررسید", breached: "گذشته از مهلت" } as const;
// A record is not a delivery: each says what happened to its message.
const ESCALATION_MESSAGE = { not_enabled: "پیامی ارسال نمی‌شود", pending: "پیام در صف ارسال", delivered: "پیام تحویل شد", failed: "ارسال پیام ناموفق", accepted: "به سرویس‌دهنده سپرده شد", unknown: "نتیجهٔ ارسال نامعلوم", cancelled: "پیام لغو شد" } as const;
/** No published policy, no target: nothing is shown as due. */
const target = (t?: Target | null) =>
  t ? <><Tag tone={TARGET_STATE[t.state][1]}>{TARGET_STATE[t.state][0]}</Tag> {when(t.dueAt)}</> : "—";

export const TICKET_STATUS: Record<TicketStatus, [string, Tone]> = {
  new: ["تازه", "warn"], in_progress: ["در حال رسیدگی", "plain"], waiting_for_customer: ["منتظر مشتری", "plain"],
  resolved: ["حل‌شده", "good"], closed: ["بسته", "plain"],
};
const NEXT: Record<TicketStatus, TicketStatus[]> = {
  new: ["in_progress", "waiting_for_customer", "resolved"], in_progress: ["waiting_for_customer", "resolved"],
  waiting_for_customer: ["in_progress", "resolved"], resolved: ["in_progress", "closed"], closed: [],
};
const tag = (status: TicketStatus) => <Tag tone={TICKET_STATUS[status][1]}>{TICKET_STATUS[status][0]}</Tag>;

const INBOX_TABS = ["mine", "unassigned"] as const;

export function SupportInbox({ can, me, operators, tickets, categories = [], onAssign, onReply, onStatus, onClassify }: {
  can: Can; me: string; operators: Operator[]; tickets: Ticket[]; categories?: Category[];
  onClassify: (ticketId: string, priority: Priority, category: string | null) => Promise<unknown>;
  onAssign: (ticketId: string, operatorId: string) => Promise<unknown>;
  onReply: (ticketId: string, body: string, internal: boolean) => Promise<unknown>;
  onStatus: (ticketId: string, status: TicketStatus) => Promise<unknown>;
}) {
  const view = can("support:view");
  const assign = can("support:assign");
  const [tab, setTab] = usePageTab(INBOX_TABS, "mine");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  useUnsavedChangesGuard(draft.trim() !== "");
  const [internal, setInternal] = useState(false);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const mine = view ? tickets.filter((t) => t.assigneeId === me) : [];
  const unassigned = tickets.filter((t) => !t.assigneeId && t.status !== "closed");
  const open = mine.find((t) => t.id === openId) ?? null;
  const [closing, setClosing] = useState<string | null>(null);
  const [switching, setSwitching] = useState<{ to: string | null } | null>(null);
  const show = (to: string | null) => { setOpenId(to); setDraft(""); setSendFailed(false); setSwitching(null); };
  const conversation = useRef<HTMLDivElement>(null);
  const opened = open?.id;
  useEffect(() => { if (opened) conversation.current?.focus(); }, [opened]);

  // Choosing is not assigning: a keyboard walks through options without acting on them.
  const assignSelect = (t: Ticket) => {
    const value = chosen[t.id] ?? t.assigneeId ?? "";
    return (
      <div className={styles.row}>
        <SelectInput label={`کارشناس ${t.reference}`} value={value} onChange={(e) => setChosen({ ...chosen, [t.id]: e.target.value })}>
          <option value="">انتخاب کارشناس</option>
          {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </SelectInput>
        <Button variant="secondary" aria-label={`ارجاع ${t.reference}`} disabled={sending || !value || value === t.assigneeId} onClick={() => void run(() => onAssign(t.id, value))}>ارجاع</Button>
      </div>
    );
  };

  // One command at a time: no second click, and no other ticket is opened under a pending reply.
  async function run(command: () => Promise<unknown>, done?: () => void) {
    if (sending) return;
    setSending(true);
    setSendFailed(false);
    try {
      await command();
      done?.();
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  }

  return (
    <Gate allowed={view || assign} permission="support:view">
      <div className={styles.stack}>
        {sending ? <p className={styles.muted} role="status">در حال ثبت…</p> : null}
        {sendFailed ? <StatusBanner tone="error">نتیجهٔ ثبت مشخص نیست. پیش از تلاش دوباره، وضعیت فعلی تیکت را بررسی کنید.{draft.trim() ? " متن شما نگه داشته شده است." : ""}</StatusBanner> : null}
        <Tabs label="صف تیکت‌ها" idBase="inbox" value={tab} onChange={setTab}
          items={[{ id: "mine", label: "ارجاع‌شده به من", count: mine.length }, { id: "unassigned", label: "بدون مسئول", count: assign ? unassigned.length : null }]} />
        <TabPanel idBase="inbox" id="mine" active={tab === "mine"}>
          <div className={styles.stack}>
            <Panel>
              <DataTable
                label="تیکت‌های من" rows={mine} rowKey={(t) => t.id} empty="تیکتی به شما ارجاع نشده است."
                columns={[
                  { label: "شماره", cell: (t) => <bdi dir="ltr">{t.reference}</bdi> },
                  { label: "موضوع", cell: (t) => t.subject },
                  { label: "وضعیت", cell: (t) => tag(t.status) },
                  { label: "اولویت", cell: (t) => PRIORITY[t.priority ?? "normal"] },
                  { label: "اولین پاسخ", cell: (t) => target(t.firstResponse) },
                  { label: "خوانده‌نشده", cell: (t) => num(t.unread ?? 0) },
                  { label: "آخرین تغییر", cell: (t) => when(t.updatedAt) },
                  { label: "گفتگو", cell: (t) => <Button variant="secondary" disabled={sending} aria-expanded={openId === t.id} aria-label={`باز کردن ${t.reference}`} onClick={() => { const to = openId === t.id ? null : t.id; if (draft.trim()) setSwitching({ to }); else show(to); }}>باز کردن</Button> },
                ]}
              />
            </Panel>
            {switching ? (
              <Confirm text="پاسخ ارسال‌نشده حذف می‌شود." action="حذف پاسخ" keep="ادامهٔ نوشتن پاسخ" onConfirm={() => show(switching.to)} onCancel={() => setSwitching(null)} />
            ) : null}
            {open ? (
              <div ref={conversation} tabIndex={-1} aria-label={`گفتگوی ${open.reference}`} role="region">
              <Panel title={`${open.reference} — ${open.subject}`}>
                <div className={styles.stack}>
                  <div className={styles.row}>
                    {tag(open.status)}
                    {can("support:handle") ? NEXT[open.status].map((s) => (
                      <Button key={s} variant="secondary" disabled={sending} onClick={() => (s === "closed" ? setClosing(open.id) : void run(() => onStatus(open.id, s)))}>تغییر به «{TICKET_STATUS[s][0]}»</Button>
                    )) : null}
                  </div>
                  {closing === open.id ? (
                    <Confirm text="تیکت بسته می‌شود و از پنل وضعیت آن دیگر تغییر نمی‌کند. مشتری تا هفت روز پس از حل‌شدن می‌تواند آن را بازگشایی کند." action="بستن تیکت" keep="تیکت باز بماند"
                      onConfirm={() => { setClosing(null); void run(() => onStatus(open.id, "closed")); }} onCancel={() => setClosing(null)} />
                  ) : null}
                  {assign ? assignSelect(open) : null}
                  {open.resolution ? <p className={styles.muted}>مهلت رفع: {target(open.resolution)}</p> : null}
                  {can("support:manage") && open.status !== "closed" ? (
                    <div className={styles.row}>
                      <SelectInput label={`اولویت ${open.reference}`} value={open.priority ?? "normal"} disabled={sending}
                        onChange={(e) => void run(() => onClassify(open.id, e.target.value as Priority, open.category ?? null))}>
                        {PRIORITY_KEYS.map((k) => <option key={k} value={k}>{PRIORITY[k]}</option>)}
                      </SelectInput>
                      <SelectInput label={`دستهٔ ${open.reference}`} value={open.category ?? ""} disabled={sending}
                        onChange={(e) => void run(() => onClassify(open.id, open.priority ?? "normal", e.target.value || null))}>
                        <option value="">بدون دسته</option>
                        {categories.filter((c) => c.active || c.key === open.category).map((c) => <option key={c.key} value={c.key}>{c.nameFa}</option>)}
                      </SelectInput>
                    </div>
                  ) : null}
                  {open.escalations?.length ? (
                    <ul className={styles.muted} aria-label="تشدیدهای ثبت‌شده">
                      {open.escalations.map((e, i) => <li key={`${e.recordedAt}-${i}`}>{when(e.recordedAt)} — {ESCALATION_TARGET[e.target]}، {ESCALATION_LEVEL[e.level]}: {ESCALATION_MESSAGE[e.notification]}</li>)}
                    </ul>
                  ) : null}
                  {open.assignments?.length ? (
                    <ul className={styles.muted} aria-label="تاریخچه ارجاع">
                      {open.assignments.map((a, i) => <li key={`${a.at}-${i}`}>{when(a.at)} — ارجاع به {operators.find((o) => o.id === a.assigneeId)?.name ?? "کارشناس"}</li>)}
                    </ul>
                  ) : null}
                  <ol className={styles.thread}>
                    {open.messages.map((m) => (
                      <li key={m.seq} className={styles.message} data-from={m.from} data-internal={m.internal}>
                        <header><strong>{m.from === "customer" ? "مشتری" : "پشتیبانی"}</strong><span>{when(m.createdAt)}</span>{m.internal ? <Tag tone="warn">یادداشت داخلی</Tag> : null}</header>
                        <p dir="auto">{m.body}</p>
                      </li>
                    ))}
                  </ol>
                  {can("support:handle") && open.status !== "closed" ? (
                    <>
                      <TextArea label={internal ? "یادداشت داخلی (مشتری نمی‌بیند)" : "پاسخ به مشتری"} rows={4} maxLength={4000} value={draft} readOnly={sending} onChange={(e) => setDraft(e.target.value)} />
                      <div className={styles.row}>
                        <label className={styles.check}><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />یادداشت داخلی</label>
                        <Button disabled={sending || !draft.trim()} onClick={() => void run(() => onReply(open.id, draft.trim(), internal), () => setDraft(""))}>{internal ? "ثبت یادداشت" : "ارسال پاسخ"}</Button>
                      </div>
                    </>
                  ) : null}
                </div>
              </Panel>
              </div>
            ) : null}
          </div>
        </TabPanel>
        <TabPanel idBase="inbox" id="unassigned" active={tab === "unassigned"}>
          <Gate allowed={assign} permission="support:assign">
            <Panel>
              <p className={styles.muted}>پیش از ارجاع فقط شماره و وضعیت نمایش داده می‌شود.</p>
              <DataTable
                label="تیکت‌های بدون مسئول" rows={unassigned} rowKey={(t) => t.id} empty="تیکت بدون مسئولی نیست."
                columns={[
                  { label: "شماره", cell: (t) => <bdi dir="ltr">{t.reference}</bdi> },
                  { label: "وضعیت", cell: (t) => tag(t.status) },
                  { label: "اولین پاسخ", cell: (t) => target(t.firstResponse) },
                  { label: "آخرین تغییر", cell: (t) => when(t.updatedAt) },
                  { label: "ارجاع", cell: assignSelect },
                ]}
              />
            </Panel>
          </Gate>
        </TabPanel>
      </div>
    </Gate>
  );
}

export function SupportReports({ can, tickets }: { can: Can; tickets: Ticket[] }) {
  const rows = (Object.keys(TICKET_STATUS) as TicketStatus[]).map((status) => {
    const matching = tickets.filter((t) => t.status === status);
    return { status, count: matching.length, unassigned: matching.filter((t) => !t.assigneeId).length };
  });
  return (
    <Gate allowed={can("support:reports_view")} permission="support:reports_view">
      <Panel title="شمار تیکت‌ها بر پایه وضعیت">
        <p className={styles.muted}>گزارش متن و موضوع تیکت ندارد. زمان پاسخ تعهد به مشتری نیست و فقط برای تیکت‌های دارای نسخهٔ منتشرشده محاسبه می‌شود.</p>
        <DataTable
          label="گزارش پشتیبانی" rows={rows} rowKey={(r) => r.status} empty=""
          columns={[
            { label: "وضعیت", cell: (r) => tag(r.status) },
            { label: "تعداد", cell: (r) => num(r.count) },
            { label: "بدون مسئول", cell: (r) => num(r.unassigned) },
          ]}
        />
      </Panel>
    </Gate>
  );
}
