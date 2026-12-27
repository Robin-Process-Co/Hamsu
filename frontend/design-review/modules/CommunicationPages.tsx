/** SYNTHETIC M08 and M10 state around the real presentation components. Memory only. */
import { useState } from "react";
import { NotificationCenter, type NotificationItem } from "@/components/communications/NotificationCenter";
import { MAX_FILE_BYTES, MAX_FILES, SupportDesk, type AttachError, type SupportTicket } from "@/components/communications/SupportDesk";
import type { DataState, Lang } from "../scenarios";

type Props = { lang: Lang; data: DataState; readOnly: boolean; onRetry: () => void };
const NOW = Date.parse("2026-12-21T07:30:00.000Z");
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const viewState = (data: DataState) => (data === "loading" ? "loading" : data === "partial" ? "error" : "ready");

export function NotificationsReview({ lang, data, onRetry }: Props) {
  const fa = lang === "fa";
  const [items, setItems] = useState<NotificationItem[]>(data === "empty" ? [] : [
    { id: "n1", read: false, createdAt: at(-1), title: fa ? "پاسخ تازه پشتیبانی (نمونه)" : "New support reply (sample)", body: fa ? "برای دیدن پاسخ به بخش پشتیبانی بروید." : "Open Support to read the reply.",
      action: { label: fa ? "رفتن به پشتیبانی" : "Go to Support", open: () => { window.location.hash = "M10"; } } },
    { id: "n2", read: false, createdAt: at(-20), title: fa ? "نیاز به تکمیل اطلاعات (نمونه)" : "More information needed (sample)", body: fa ? "برای مشاهده جزئیات وارد بخش احراز هویت شوید." : "Open Verification to see the details." },
    { id: "n3", read: true, createdAt: at(-90), title: fa ? "درخواست دریافت شد (نمونه)" : "Request received (sample)", body: fa ? "درخواست شما ثبت شد." : "Your request was recorded." },
  ]);
  return (
    <NotificationCenter items={items} state={viewState(data)} onRetry={onRetry}
      onRead={(id) => setItems((all) => all.map((i) => (i.id === id ? { ...i, read: true } : i)))}
      onReadAll={() => setItems((all) => all.map((i) => ({ ...i, read: true })))} />
  );
}

export function SupportReview({ lang, data, readOnly, onRetry }: Props) {
  const fa = lang === "fa";
  const [tickets, setTickets] = useState<SupportTicket[]>(data === "empty" ? [] : [
    { id: "t1", reference: "T-1001", unread: 1, files: [{ name: "gazette-sample.pdf", state: "clean" }, { name: "scan-sample.jpg", state: "rescan" }], status: "waiting_for_customer", updatedAt: at(-2), subject: fa ? "پرسش درباره مدارک شرکت (نمونه)" : "Question about company documents (sample)", messages: [
      { seq: 1, from: "customer", createdAt: at(-20), body: fa ? "کدام مدرک را باید دوباره بفرستم؟" : "Which document should I send again?" },
      { seq: 2, from: "operator", createdAt: at(-2), body: fa ? "لطفاً آخرین روزنامه رسمی را بررسی کنید." : "Please check the latest official gazette." },
    ] },
    { id: "t3", reference: "T-0870", status: "resolved", updatedAt: at(-600), subject: fa ? "درخواست قدیمی (نمونه)" : "Old request (sample)", messages: [
      { seq: 1, from: "customer", createdAt: at(-610), body: fa ? "پرسش قدیمی" : "An old question" },
    ] },
    { id: "t2", reference: "T-0992", canReopen: true, status: "resolved", updatedAt: at(-200), subject: fa ? "تغییر زبان حساب (نمونه)" : "Changing the account language (sample)", messages: [
      { seq: 1, from: "customer", createdAt: at(-210), body: fa ? "چطور زبان را تغییر دهم؟" : "How do I change the language?" },
    ] },
  ]);
  const change = (id: string, next: (t: SupportTicket) => Partial<SupportTicket>) =>
    setTickets((all) => all.map((t) => (t.id === id ? { ...t, ...next(t) } : t)));
  // Stands in for the service answer, so the upload states can be reviewed. Nothing is sent.
  async function attach(id: string, file: File): Promise<AttachError | null> {
    const held = tickets.find((t) => t.id === id)?.files ?? [];
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) return "type";
    if (file.size > MAX_FILE_BYTES) return "size";
    if (held.length >= MAX_FILES) return "count";
    change(id, () => ({ files: [...held, { name: file.name, state: "scanning" }] }));
    return null;
  }

  return (
    <SupportDesk onAttach={attach} onOpen={(id) => change(id, () => ({ unread: 0 }))}
      onReopen={async (id) => change(id, () => ({ status: "in_progress", canReopen: false, updatedAt: at(0) }))}
      tickets={tickets} state={viewState(data)} readOnly={readOnly} onRetry={onRetry}
      onCreate={async (subject, body) => setTickets((all) => [{ id: `t${all.length + 3}`, reference: `T-${1002 + all.length}`, status: "new", updatedAt: at(0), subject, messages: [{ seq: 1, from: "customer", createdAt: at(0), body }] }, ...all])}
      onReply={async (id, body) => setTickets((all) => all.map((t) => (t.id === id ? { ...t, status: "in_progress", updatedAt: at(0), messages: [...t.messages, { seq: t.messages.length + 1, from: "customer", createdAt: at(0), body }] } : t)))} />
  );
}
