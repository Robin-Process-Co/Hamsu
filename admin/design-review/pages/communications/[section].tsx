/**
 * SYNTHETIC preview of the Admin communication pages. Not a production route: build.sh copies
 * it into the throwaway review copy only. Records are invented, state lives in memory, and no
 * API is called for them. The key switches show what each permission alone reveals.
 */
import Head from "next/head";
import { useRouter } from "next/router";
import { useState } from "react";
import { AdminShell } from "@/components/AdminShell";
import { SECTIONS, SectionLinks, type SectionId } from "@/components/communications/kit";
import { CommandRefused, SmsProviders, type SmsProvider } from "@/components/communications/sms-providers";
import { DeliveryMonitor, Incidents, Overview, type Delivery, type Incident } from "@/components/communications/operations";
import { ServiceLevels, type PolicyVersion, type SupportPolicy } from "@/components/communications/service-levels";
import { Contacts, Groups, Routing, Templates, type Contact, type Group, type Route, type Template } from "@/components/communications/settings";
import { SupportInbox, SupportReports, type Ticket } from "@/components/communications/support";
import styles from "@/components/communications/comms.module.css";

const KEYS = [
  "communications:view", "communications:recipients_manage", "communications:templates_manage", "communications:templates_publish",
  "communications:channels_manage", "communications:delivery_view", "communications:delivery_retry",
  "support:view", "support:handle", "support:assign", "support:manage", "support:reports_view",
];
const NOW = Date.parse("2026-12-21T07:30:00.000Z");
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

const INCIDENTS: Incident[] = [
  { incidentId: "i1", affectedService: "competition-service", startedAt: at(-1.2), blockedAt: at(-0.8), restricted: false, restrictedOperations: [], recoveredAt: null, reminderSentAt: at(-0.1), undelivered: 1, pending: 1 },
  { incidentId: "i2", affectedService: "opportunity-service", startedAt: at(-30), blockedAt: null, restricted: false, restrictedOperations: null, recoveredAt: at(-29), undelivered: 0, pending: 0 },
  { incidentId: "i3", affectedService: "opportunity-service", startedAt: at(-2), blockedAt: at(-1.7), restricted: true, restrictedOperations: ["opportunity.publication", "competition.activation"], recoveredAt: null, undelivered: 0, pending: 0 },
];
const delivery = (notificationId: string, channel: Delivery["channel"], status: string, failureCode: string | null, recipientLabel: string | null, recipient: string | null): Delivery =>
  ({ notificationId, eventType: "config.sync_blocked", channel, status, failureCode, attemptCount: status === "pending" ? 0 : 1, createdAt: at(-0.8), recipientLabel, recipient });
const DELIVERIES: Delivery[] = [
  delivery("d1", "in_app", "delivered", null, null, null),
  delivery("d2", "sms", "failed", "SMS_PROVIDER_NOT_CONFIGURED", "کشیک عملیات (نمونه)", "+98******0001"),
  delivery("d3", "email", "accepted", null, "کشیک عملیات (نمونه)", "o***@example.test"),
  { ...delivery("d6", "sms", "accepted", null, "کشیک عملیات (نمونه)", "+98******0001"), deliveryState: "failed" },
  { ...delivery("d7", "sms", "accepted", null, "سرپرست فنی (نمونه)", "+98******0002"), deliveryState: "delivered" },
  delivery("d4", "email", "pending", null, "سرپرست فنی (نمونه)", "t***@example.test"),
  { ...delivery("d5", "email", "cancelled", "SUPERSEDED_BY_RECOVERY", "کشیک عملیات (نمونه)", "o***@example.test"), cancelledAt: at(-0.5) },
];
const CONTACTS: Contact[] = [
  { contactId: "c1", label: "کشیک عملیات (نمونه)", phone: "+98******0001", email: "o***@example.test", phoneVerified: true, emailVerified: true, active: true, version: 1 },
  { contactId: "c2", label: "سرپرست فنی (نمونه)", phone: null, email: "t***@example.test", phoneVerified: false, emailVerified: false, active: true, version: 1 },
];
const GROUPS: Group[] = [{ groupId: "g1", name: "عملیات", members: ["c1"] }, { groupId: "g2", name: "فنی", members: ["c2"] }];
const ROUTES: Route[] = [{ eventType: "config.sync_blocked", groupId: "g1", channel: "sms" }, { eventType: "config.sync_blocked", groupId: "g1", channel: "email" }];
// The wording the owner approved on 2026-12-25. Still drafts: nothing is published.
const APPROVED: [string, string, string][] = [
  ["config.sync_stale", "هشدار: همگام‌سازی پیکربندی متوقف شده است", "همسو: همگام‌سازی تنظیمات سرویس {{service_name}} از {{started_at}} با مشکل مواجه شده است. آخرین نسخه معتبر: {{version_no}}."],
  ["config.sync_blocked", "بحرانی: انتشار و فعال‌سازی متوقف شد", "همسو: به دلیل تداوم اختلال در همگام‌سازی تنظیمات سرویس {{service_name}}، انتشار فرصت‌های جدید و فعال‌سازی رقابت‌ها موقتاً متوقف شده است. آخرین نسخه معتبر: {{version_no}}."],
  ["config.sync_reminder", "یادآوری: اختلال همگام‌سازی پیکربندی ادامه دارد", "همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} که از {{started_at}} آغاز شده، همچنان ادامه دارد. لطفاً وضعیت سرویس را بررسی کنید."],
  ["config.sync_recovered", "رفع شد: همگام‌سازی پیکربندی برقرار است", "همسو: اختلال در همگام‌سازی تنظیمات سرویس {{service_name}} در {{recovered_at}} برطرف شد. نسخه معتبر فعلی: {{version_no}}."],
];
const TEMPLATES: Template[] = (["sms", "email", "in_app"] as const).flatMap((channel) =>
  [
    // English drafts (V18): same key and version as a Persian text, a different language.
    { templateKey: "config.sync_stale", channel, locale: "en-US" as const, version: 2, status: "draft" as const,
      subject: channel === "sms" ? null : "Warning: configuration synchronization is failing",
      body: "Hamsu: configuration synchronization of competitions has been failing since 2027-01-10, 13:30. Last valid version: 7." },
    ...APPROVED.map(([templateKey, subject, body]) => ({ templateKey, channel, locale: "fa-IR" as const, version: 2, status: "draft" as const, subject: channel === "sms" ? null : subject, body })),
    { templateKey: "config.sync_blocked.unrestricted", channel, locale: "fa-IR" as const, version: 1, status: "draft" as const,
      subject: channel === "sms" ? null : "اختلال پایدار در همگام‌سازی تنظیمات سرویس رقابت‌ها",
      body: channel === "sms"
        ? "همسو: همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۱۵ دقیقه با اختلال مواجه شده است. این اختلال به‌خودی‌خود موجب توقف رقابت‌های جاری نمی‌شود. بررسی فنی ضروری است."
        : "همگام‌سازی تنظیمات سرویس رقابت‌ها بیش از ۹۰۰ ثانیه با اختلال مواجه شده است. این رخداد به‌خودی‌خود موجب اعمال محدودیت عملیاتی در سرویس رقابت‌ها نمی‌شود. بررسی علت اختلال و بازیابی همگام‌سازی معتبر ضروری است." },
    { templateKey: "config.sync_blocked.publication", channel, locale: "fa-IR" as const, version: 1, status: "draft" as const,
      subject: channel === "sms" ? null : "توقف موقت انتشار فرصت‌های جدید",
      body: channel === "sms"
        ? "همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، انتشار فرصت‌های جدید موقتاً متوقف شده است."
        : "به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، انتشار فرصت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است." },
    { templateKey: "config.sync_blocked.activation", channel, locale: "fa-IR" as const, version: 1, status: "draft" as const,
      subject: channel === "sms" ? null : "توقف موقت فعال‌سازی رقابت‌های جدید",
      body: channel === "sms"
        ? "همسو: به‌دلیل اختلال پایدار در همگام‌سازی تنظیمات، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است."
        : "به‌دلیل اختلال بیش از ۹۰۰ ثانیه در همگام‌سازی تنظیمات معتبر، فعال‌سازی رقابت‌های جدید موقتاً متوقف شده است. بررسی فنی و بازیابی همگام‌سازی ضروری است." },
    ...(channel === "in_app" ? [] : [{ templateKey: "contact.verification", channel, locale: "fa-IR" as const, version: 1, status: "draft" as const, subject: null,
      body: "همسو: کد تأیید اطلاعات تماس سازمانی شما: {{code}}. این کد را در اختیار دیگران قرار ندهید." }]),
  ]);
const POLICY: SupportPolicy = {
  timezone: "Asia/Tehran",
  week: Object.fromEntries(["6", "0", "1", "2", "3"].map((d) => [d, [["09:00", "17:00"]] as [string, string][]])),
  holidays: ["2027-03-21"],
  targets: {
    critical: { firstResponseMinutes: 30, resolutionMinutes: null, clock: "business" },
    high: { firstResponseMinutes: 120, resolutionMinutes: null, clock: "business" },
    normal: { firstResponseMinutes: 480, resolutionMinutes: null, clock: "business" },
    low: { firstResponseMinutes: 1440, resolutionMinutes: null, clock: "business" },
  },
  categories: [{ key: "account", nameFa: "حساب کاربری", nameEn: "Account", active: true }],
  escalation: { atPercent: 80, groupId: "g1" },
};
const OPERATORS = [{ id: "me", name: "من (نمونه)" }, { id: "o2", name: "کارشناس دوم (نمونه)" }];
const TICKETS: Ticket[] = [
  { id: "t1", reference: "T-1001", subject: "پرسش درباره وضعیت احراز هویت", status: "in_progress", assigneeId: "me", unread: 1, priority: "high", firstResponse: { dueAt: at(1), state: "at_risk" }, escalations: [{ target: "first_response", level: "approaching", recordedAt: at(-1), notification: "not_enabled" }], assignments: [{ at: at(-4), assigneeId: "me" }], updatedAt: at(-2), messages: [
    { seq: 1, from: "customer", internal: false, body: "سلام، وضعیت درخواست من چیست؟", createdAt: at(-5) },
    { seq: 2, from: "operator", internal: true, body: "پرونده در صف بررسی است (یادداشت نمونه).", createdAt: at(-3) },
    { seq: 3, from: "operator", internal: false, body: "درخواست شما ثبت شده و در حال بررسی است.", createdAt: at(-2) },
  ] },
  { id: "t2", reference: "T-1002", subject: "مشکل بارگذاری مدرک", status: "new", assigneeId: null, updatedAt: at(-1), messages: [{ seq: 1, from: "customer", internal: false, body: "فایل بارگذاری نمی‌شود.", createdAt: at(-1) }] },
];

const PROVIDERS: SmsProvider[] = [
  { key: "magfa", enabled: false, isDefault: true, sender: null, version: 1, available: true, credentialsDelivered: false, sendingSwitch: false },
  { key: "finnotech", enabled: false, isDefault: false, sender: null, version: 1, available: false, credentialsDelivered: false, sendingSwitch: false },
];
/** Synthetic states of the provider page; the sender is not a real line. */
const PROVIDER_STATES = [
  ["not-configured", "تنظیم نشده"], ["configured-off", "تنظیم شده، ارسال خاموش"],
  ["refused", "ثبت رد می‌شود"], ["unknown", "نتیجهٔ ثبت نامشخص"], ["switch-on", "کلید سرور روشن"],
] as const;

export default function CommunicationsReview() {
  const router = useRouter();
  // The SMS provider page is real now; the preview of its states has its own address.
  const wanted = router.query.section === "provider-states" ? "sms-providers" : router.query.section;
  const section = SECTIONS.find((s) => s.id === wanted)?.id as SectionId | undefined;
  const [keys, setKeys] = useState<string[]>(KEYS);
  const [contacts, setContacts] = useState(CONTACTS);
  const [templates, setTemplates] = useState(TEMPLATES);
  const [routes, setRoutes] = useState(ROUTES);
  const [groups, setGroups] = useState<Group[]>(GROUPS);
  // Synthetic: a draft saved here belongs to this operator, the preset one to another.
  const [active, setActive] = useState<PolicyVersion | null>(null);
  const [draft, setDraft] = useState<PolicyVersion | null>({ version: 1, own: false, document: POLICY });
  const [tickets, setTickets] = useState(TICKETS);
  const [failing, setFailing] = useState(false);
  const [providerState, setProviderState] = useState<(typeof PROVIDER_STATES)[number][0]>("not-configured");
  const [providers, setProviders] = useState(PROVIDERS);
  if (!section) return null;
  const can = (key: string) => keys.includes(key);
  const patch = (id: string, change: (t: Ticket) => Partial<Ticket>) =>
    setTickets((all) => all.map((t) => (t.id === id ? { ...t, ...change(t), updatedAt: at(0) } : t)));
  const title = SECTIONS.find((s) => s.id === section)!.label;

  return (
    <AdminShell title={title} support={SECTIONS.find((s) => s.id === section)!.note}>
      <Head><title>{`${title} | بازبینی`}</title></Head>
      <div className={styles.stack}>
        <SectionLinks current={section} />
        {section === "overview" ? <Overview can={can} incidents={INCIDENTS} deliveries={DELIVERIES} /> : null}
        {section === "incidents" ? <Incidents can={can} incidents={INCIDENTS} /> : null}
        {section === "sms-providers" ? (
          <SmsProviders can={can}
            providers={providerState === "not-configured" ? providers : providers.map((p) => (p.key === "magfa" ? { ...p, sender: p.sender ?? "3000000000", credentialsDelivered: true, sendingSwitch: providerState === "switch-on" } : p))}
            onSave={async (key, input) => {
              if (providerState === "refused") throw new CommandRefused("VERSION_CONFLICT");
              if (providerState === "unknown") throw new Error("synthetic lost answer");
              setProviders((all) => all.map((p) => (p.key === key ? { ...p, enabled: input.enabled, sender: input.sender, version: p.version + 1 } : p)));
            }}
            onBalance={async () => ({ balance: "0" })}
            onReload={async () => undefined} />
        ) : null}
        {section === "sms-providers" ? (
          <fieldset className={styles.channel} data-review-states>
            <legend>حالت ساختگی این بازبینی</legend>
            {PROVIDER_STATES.map(([id, label]) => (
              <label key={id} className={styles.check}>
                <input type="radio" name="provider-state" checked={providerState === id} onChange={() => setProviderState(id)} />
                {label}
              </label>
            ))}
          </fieldset>
        ) : null}
        {section === "delivery" ? <DeliveryMonitor can={can} deliveries={DELIVERIES} /> : null}
        {section === "contacts" ? (
          <Contacts can={can} contacts={contacts} groups={groups}
            onAdd={async (input) => setContacts([...contacts, { contactId: `c${contacts.length + 1}`, label: input.label, phone: input.phone ? "+98******0000" : null, email: input.email ? "n***@example.test" : null, phoneVerified: false, emailVerified: false, active: true, version: 1 }])}
            onToggle={async (id) => setContacts(contacts.map((c) => (c.contactId === id ? { ...c, active: !c.active } : c)))}
            onSendCode={async () => undefined}
            onConfirm={(id, channel, code) => {
              // Synthetic rule: this preview sends nothing and accepts only 123456.
              if (code !== "123456") return false;
              setContacts(contacts.map((c) => (c.contactId === id ? { ...c, ...(channel === "sms" ? { phoneVerified: true } : { emailVerified: true }) } : c)));
              return true;
            }} />
        ) : null}
        {section === "contacts" ? (
          <Groups can={can} contacts={contacts} groups={groups}
            onAddGroup={async (name) => setGroups((all) => [...all, { groupId: `g${all.length + 1}`, name, members: [], active: true }])}
            onGroupActive={async (groupId, on) => setGroups((all) => all.map((g) => (g.groupId === groupId ? { ...g, active: on } : g)))}
            onMember={async (groupId, contactId, member) => setGroups((all) => all.map((g) => (g.groupId === groupId
              ? { ...g, members: member ? [...g.members, contactId] : g.members.filter((id) => id !== contactId) } : g)))} />
        ) : null}
        {section === "service-levels" ? (
          <ServiceLevels can={can} active={active} draft={draft} initial={POLICY} groups={groups}
            onSave={async (document, expected) => setDraft({ version: Math.max(expected, active?.version ?? 0) + 1, own: true, document })}
            onPublish={async () => { setActive(draft); setDraft(null); }} />
        ) : null}
        {section === "templates" ? (
          <Templates can={can} templates={templates} publicationOpen={false}
            onHistory={async (t) => [
              { version: t.version, status: t.status, subject: t.subject, body: t.body, createdAt: at(-1) },
              { version: t.version - 1, status: "retired" as const, subject: t.subject, body: `${t.body} (نسخهٔ پیشین)`, createdAt: at(-30) },
            ]}
            onRestore={async () => undefined}
            onSaveDraft={async (templateKey, channel, locale, body) => setTemplates([...templates.filter((t) => !(t.templateKey === templateKey && t.channel === channel && t.locale === locale && t.status === "draft")), { templateKey, channel, locale, version: 3, status: "draft", subject: null, body, ownDraft: true }])}
            onPublish={async (chosen) => setTemplates(templates.filter((t) => !(t.templateKey === chosen.templateKey && t.channel === chosen.channel && t.locale === chosen.locale && t !== chosen)).map((t) => (t === chosen ? { ...t, status: "active" } : t)))} />
        ) : null}
        {section === "routing" ? (
          <Routing can={can} groups={groups} routes={routes}
            onToggle={async (route) => setRoutes((all) => {
              const same = (r: Route) => r.eventType === route.eventType && r.groupId === route.groupId && r.channel === route.channel;
              return all.some(same) ? all.filter((r) => !same(r)) : [...all, route];
            })} />
        ) : null}
        {section === "support" ? (
          <SupportInbox can={can} me="me" operators={OPERATORS} tickets={tickets} categories={POLICY.categories}
            onClassify={async (id, priority, category) => patch(id, () => ({ priority, category }))}
            onAssign={async (id, assigneeId) => patch(id, (t) => ({ assigneeId, assignments: [...(t.assignments ?? []), { at: at(0), assigneeId }] }))}
            onStatus={async (id, status) => patch(id, () => ({ status }))}
            onReply={async (id, body, internal) => {
              if (failing) throw new Error("synthetic failure");
              patch(id, (t) => ({ messages: [...t.messages, { seq: t.messages.length + 1, from: "operator", internal, body, createdAt: at(0) }] }));
            }} />
        ) : null}
        {section === "reports" ? <SupportReports can={can} tickets={tickets} /> : null}
        <details data-review-keys>
          <summary>مجوزهای ساختگی این بازبینی</summary>
          <label className={styles.check}>
            <input type="checkbox" data-review-fail checked={failing} onChange={() => setFailing(!failing)} />
            خطای ساختگی در ارسال پاسخ
          </label>
          {KEYS.map((key) => (
            <label key={key} className={styles.check}>
              <input type="checkbox" checked={can(key)} onChange={() => setKeys(can(key) ? keys.filter((k) => k !== key) : [...keys, key])} />
              <bdi dir="ltr">{key}</bdi>
            </label>
          ))}
        </details>
      </div>
    </AdminShell>
  );
}
