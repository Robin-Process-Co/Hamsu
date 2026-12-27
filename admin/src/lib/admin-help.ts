/**
 * Contextual help of the Admin pages: what a page is for and what its actions cause, in the words
 * an operator uses. It says only what the page and its service do today. No permission key,
 * decision number or code belongs here (admin-nav.test.cjs).
 */
export type HelpTopic = { title: string; text: string };
export type PageHelp = { path: string; purpose: string; topics: readonly HelpTopic[] };

export const ADMIN_HELP: readonly PageHelp[] = [
  {
    path: "/",
    purpose: "کارهایی را نشان می‌دهد که هم‌اکنون منتظر رسیدگی‌اند و حساب شما اجازهٔ دیدنشان را دارد.",
    topics: [
      { title: "چرا بخشی را نمی‌بینم؟", text: "هر حساب فقط بخش‌هایی را می‌بیند که مجوزشان برای آن ثبت شده است. برای دسترسی بیشتر با مدیر سامانه تماس بگیرید." },
      { title: "عددها از کجا می‌آیند؟", text: "هنگام بازشدن صفحه از خود سامانه خوانده می‌شوند. برای دیدن وضعیت تازه، صفحه را دوباره باز کنید." },
    ],
  },
  {
    path: "/identity/kyc/queues",
    purpose: "پرونده‌های احراز هویت افراد و شرکت‌ها که در بررسی‌اند یا برای اصلاح به متقاضی برگشته‌اند.",
    topics: [
      { title: "از کدام پرونده شروع کنم؟", text: "پرونده‌ای که مدت بیشتری بدون تغییر مانده، بالای فهرست است." },
      { title: "«در بررسی» و «نیاز به اصلاح»", text: "پروندهٔ «در بررسی» منتظر اقدام بازبین است. پروندهٔ «نیاز به اصلاح» منتظر متقاضی است و تا ارسال دوبارهٔ او اقدامی ندارد." },
      { title: "پرونده در فهرست نیست", text: "پرونده‌ای که تأیید یا رد نهایی شده، دیگر در این صف نشان داده نمی‌شود." },
    ],
  },
  {
    path: "/identity/kyc/cases",
    purpose: "شواهد یک پرونده را می‌بینید و اقدام بازبین را ثبت می‌کنید.",
    topics: [
      { title: "درخواست اصلاح", text: "پرونده با دلیل شما به متقاضی برمی‌گردد. این تصمیم نهایی نیست." },
      { title: "تأیید یا رد نهایی", text: "پس از ثبت قابل بازگشت نیست. تأیید هویت، صلاحیت مشارکت در بازار را فعال نمی‌کند." },
      { title: "دلیل را چه کسی می‌بیند؟", text: "متقاضی دلیل را می‌بیند و متن آن در سابقهٔ پرونده می‌ماند. اطلاعات محرمانه یا یادداشت داخلی در آن ننویسید." },
      { title: "امتیازها چه می‌گویند؟", text: "امتیازها همان پاسخ سرویس احراز هویت‌اند. برایشان حد قبولی تعیین نشده است و تصمیم با بازبین است." },
    ],
  },
];

/** Help of the page at `pathname`, or null when none is written for it. */
export function helpFor(pathname: string): PageHelp | null {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return ADMIN_HELP.find((page) => path === page.path || (page.path !== "/" && path.startsWith(`${page.path}/`))) ?? null;
}
