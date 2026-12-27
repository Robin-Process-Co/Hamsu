/**
 * SYNTHETIC module content for the design review (main-menu.md §3, §7). Not production code.
 *
 * Every record, company, person, amount and date is invented. Tabs follow the candidate views
 * listed in main-menu.md; they are layout material for review, not approved state models.
 * Boundaries are kept: no wallet, balance, payment gateway or client-side allocation (M04, M07).
 */
import { L, type CollectionSpec, type FormSpec, type Row, type Text } from "./kit";

const NOW = Date.parse("2026-12-21T07:30:00.000Z");
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

const T = (tone: Row["status"]["tone"], fa: string, en: string) => ({ tone, label: L(fa, en) });
const ton = (n: number) => ({ num: n, unit: L("تن", "t") });
const rial = (n: number) => ({ num: n, unit: L("ریال", "IRR") });

const PRODUCTS = {
  gasoil: L("گازوئیل ۵۰ ppm", "Gasoil 50 ppm"),
  bitumen: L("قیر ۶۰/۷۰", "Bitumen 60/70"),
  base: L("روغن پایه SN500", "Base oil SN500"),
  naphtha: L("نفتای سبک", "Light naphtha"),
  sulfur: L("گوگرد گرانول", "Granular sulphur"),
};
const PLACES = {
  bandar: L("بندرعباس", "Bandar Abbas"),
  arak: L("اراک", "Arak"),
  tabriz: L("تبریز", "Tabriz"),
  abadan: L("آبادان", "Abadan"),
  isfahan: L("اصفهان", "Isfahan"),
};
const SIDE = { supply: L("عرضه", "Supply"), demand: L("تقاضا", "Demand") };

/* Forms */

export const OFFER_FORM: FormSpec = {
  id: "offer",
  title: L("ثبت پیشنهاد", "Submit an offer"),
  intro: L(
    "پیشنهاد شما پس از ثبت تا پایان مهلت رسمی قابل ویرایش است. نتیجه فقط از سوی سامانه اعلام می‌شود.",
    "Your offer can be changed until the official deadline. Only the platform announces the result.",
  ),
  fields: [
    { id: "qty", label: L("مقدار (تن)", "Quantity (t)"), kind: "number", required: true, help: L("حداقل ۵۰ تن", "At least 50 t") },
    { id: "price", label: L("قیمت واحد (ریال)", "Unit price (IRR)"), kind: "number", required: true },
    { id: "valid", label: L("اعتبار پیشنهاد تا", "Offer valid until"), kind: "date", required: true },
    { id: "delivery", label: L("محل تحویل", "Delivery point"), kind: "select", required: true, options: Object.values(PLACES) },
    { id: "note", label: L("توضیحات", "Notes"), kind: "textarea" },
    { id: "terms", label: L("شرایط این فرصت را خوانده‌ام و می‌پذیرم.", "I have read and accept this opportunity's terms."), kind: "checkbox", required: true },
  ],
  submit: L("ثبت پیشنهاد", "Submit offer"),
  success: L("پیشنهاد نمونه ثبت شد (فقط در بازبینی).", "Sample offer recorded (review only)."),
};

const OPPORTUNITY_FORM: FormSpec = {
  id: "opportunity",
  title: L("ایجاد فرصت", "Create an opportunity"),
  intro: L(
    "فرصت پس از ثبت برای بررسی ارسال می‌شود و تا تأیید منتشر نمی‌شود.",
    "The opportunity is sent for review and is not published until approved.",
  ),
  fields: [
    { id: "side", label: L("نوع", "Type"), kind: "select", required: true, options: Object.values(SIDE) },
    { id: "product", label: L("محصول", "Product"), kind: "select", required: true, options: Object.values(PRODUCTS) },
    { id: "qty", label: L("مقدار کل (تن)", "Total quantity (t)"), kind: "number", required: true },
    { id: "min", label: L("حداقل مقدار هر پیشنهاد (تن)", "Minimum offer (t)"), kind: "number" },
    { id: "place", label: L("محل تحویل", "Delivery point"), kind: "select", required: true, options: Object.values(PLACES) },
    { id: "deadline", label: L("مهلت دریافت پیشنهاد", "Offer deadline"), kind: "date", required: true },
    { id: "spec", label: L("مشخصات فنی", "Technical specification"), kind: "textarea", required: true },
  ],
  submit: L("ارسال برای بررسی", "Send for review"),
  success: L("فرصت نمونه برای بررسی ارسال شد (فقط در بازبینی).", "Sample opportunity sent for review (review only)."),
};

const RECEIPT_FORM: FormSpec = {
  id: "receipt",
  title: L("ارسال رسید پرداخت", "Send a payment receipt"),
  intro: L(
    "رسید به همین صورتحساب متصل می‌شود و پس از بررسی کارشناس، وضعیت آن به‌روز می‌شود. پرداخت آنلاین در این مرحله وجود ندارد.",
    "The receipt is attached to this invoice and its status updates after review. There is no online payment at this stage.",
  ),
  fields: [
    { id: "ref", label: L("شماره پیگیری بانکی", "Bank reference number"), kind: "text", required: true, ltr: true, pattern: /^\d{6,20}$/, patternError: L("شماره پیگیری باید ۶ تا ۲۰ رقم باشد.", "The reference must be 6 to 20 digits.") },
    { id: "amount", label: L("مبلغ واریزی (ریال)", "Amount paid (IRR)"), kind: "number", required: true },
    { id: "paid", label: L("تاریخ واریز", "Payment date"), kind: "date", required: true },
    { id: "file", label: L("تصویر رسید", "Receipt image"), kind: "file", required: true, help: L("PDF یا تصویر، حداکثر ۵ مگابایت", "PDF or image, up to 5 MB") },
  ],
  submit: L("ارسال رسید", "Send receipt"),
  success: L("رسید نمونه برای بررسی ارسال شد (فقط در بازبینی).", "Sample receipt sent for review (review only)."),
};

const SIGN_FORM: FormSpec = {
  id: "sign",
  title: L("تأیید و امضای تعهدنامه", "Confirm and sign the commitment"),
  intro: L("امضا با کد یک‌بارمصرف پیامکی انجام می‌شود. در بازبینی پیامکی ارسال نمی‌شود.", "Signing uses a one-time SMS code. No SMS is sent in the review."),
  fields: [
    { id: "code", label: L("کد تأیید", "Verification code"), kind: "text", required: true, ltr: true, pattern: /^\d{6}$/, patternError: L("کد ۶ رقمی را وارد کنید.", "Enter the 6-digit code.") },
    { id: "ack", label: L("مفاد تعهدنامه را خوانده‌ام.", "I have read the commitment."), kind: "checkbox", required: true },
  ],
  submit: L("امضا", "Sign"),
  success: L("امضای نمونه ثبت شد (فقط در بازبینی).", "Sample signature recorded (review only)."),
};

export const TICKET_FORM: FormSpec = {
  id: "ticket",
  title: L("درخواست پشتیبانی جدید", "New support request"),
  fields: [
    { id: "topic", label: L("موضوع", "Topic"), kind: "select", required: true, options: [L("احراز هویت", "Verification"), L("فرصت یا پیشنهاد", "Opportunity or offer"), L("صورتحساب و پرداخت", "Invoice and payment"), L("حساب کاربری", "Account")] },
    { id: "subject", label: L("عنوان", "Subject"), kind: "text", required: true, wide: true },
    { id: "body", label: L("شرح درخواست", "Description"), kind: "textarea", required: true },
    { id: "ref", label: L("شناسه مرتبط (اختیاری)", "Related reference (optional)"), kind: "text", ltr: true },
  ],
  submit: L("ارسال درخواست", "Send request"),
  success: L("درخواست نمونه ثبت شد (فقط در بازبینی).", "Sample request recorded (review only)."),
};

const REPLY_FORM: FormSpec = {
  id: "reply",
  title: L("پاسخ به درخواست", "Reply to the request"),
  fields: [{ id: "body", label: L("پیام شما", "Your message"), kind: "textarea", required: true }],
  submit: L("ارسال پاسخ", "Send reply"),
  success: L("پاسخ نمونه ثبت شد (فقط در بازبینی).", "Sample reply recorded (review only)."),
};

/* M02 Marketplace */

function opp(id: string, tab: "supply" | "demand", product: keyof typeof PRODUCTS, place: keyof typeof PLACES, qty: number, hours: number, status: Row["status"]): Row {
  return {
    id,
    tab,
    title: L(`${PRODUCTS[product].fa} · ${id}`, `${PRODUCTS[product].en} · ${id}`),
    cells: { id: { ltr: id }, product: PRODUCTS[product], side: SIDE[tab], qty: ton(qty), place: PLACES[place], deadline: { date: at(hours) } },
    status,
    facts: [
      { label: L("شناسه فرصت", "Opportunity ID"), value: { ltr: id } },
      { label: L("نوع", "Type"), value: SIDE[tab] },
      { label: L("محصول", "Product"), value: PRODUCTS[product] },
      { label: L("مقدار کل", "Total quantity"), value: ton(qty) },
      { label: L("حداقل هر پیشنهاد", "Minimum offer"), value: ton(50) },
      { label: L("محل تحویل", "Delivery point"), value: PLACES[place] },
      { label: L("مهلت رسمی پیشنهاد", "Official offer deadline"), value: { date: at(hours) } },
      { label: L("برگزارکننده", "Organizer"), value: L("شرکت نمونه پالایش آرین", "Sample Arian Refining Co.") },
    ],
    timeline: [
      { date: at(-50), text: L("فرصت منتشر شد", "Opportunity published") },
      { date: at(-20), text: L("اصلاحیه مشخصات فنی منتشر شد", "Specification amendment published") },
    ],
    documents: [L("برگه مشخصات فنی (PDF)", "Technical data sheet (PDF)"), L("شرایط عمومی معامله", "General terms")],
    actions: [{ label: L("ثبت پیشنهاد", "Submit an offer"), primary: true, form: OFFER_FORM }],
  };
}

export const MARKETPLACE: CollectionSpec = {
  id: "M02",
  title: L("بازار", "Marketplace"),
  intro: L("فرصت‌هایی که اجازه مشاهده آن‌ها را دارید. ثبت پیشنهاد شرایط جداگانه دارد.", "Opportunities you may view. Submitting an offer has separate conditions."),
  // Buying looks at supply opportunities; selling answers demand ones.
  tabs: [{ id: "all", label: L("همه", "All") }, { id: "supply", label: L("خرید", "Buying") }, { id: "demand", label: L("فروش", "Selling") }],
  search: L("جستجو در فرصت‌ها", "Search opportunities"),
  filter: { label: L("محصول", "Product"), column: "product", options: [L("همه محصولات", "All products"), ...Object.values(PRODUCTS)] },
  columns: [
    { id: "id", label: L("شناسه", "ID") },
    { id: "product", label: L("محصول", "Product") },
    { id: "side", label: L("نوع", "Type") },
    { id: "qty", label: L("مقدار", "Quantity"), numeric: true },
    { id: "place", label: L("محل تحویل", "Delivery") },
    { id: "deadline", label: L("مهلت", "Deadline"), numeric: true },
  ],
  rows: [
    opp("OPP-SYN-101", "supply", "gasoil", "bandar", 1200, 50, T("success", "باز", "Open")),
    opp("OPP-SYN-102", "demand", "bitumen", "arak", 3500, 6, T("warning", "نزدیک به مهلت", "Closing soon")),
    opp("OPP-SYN-103", "supply", "base", "tabriz", 800, 120, T("success", "باز", "Open")),
    opp("OPP-SYN-104", "demand", "naphtha", "abadan", 2000, 30, T("success", "باز", "Open")),
    opp("OPP-SYN-105", "supply", "sulfur", "isfahan", 5000, 200, T("info", "به‌زودی", "Upcoming")),
  ],
  emptyTitle: L("فرصت فعالی برای نمایش نیست", "No active opportunity to show"),
  emptyBody: L("فرصت‌های جدید پس از انتشار اینجا نمایش داده می‌شوند.", "New opportunities appear here once published."),
};

/* M03 My Opportunities */

function mine(id: string, tab: string, product: keyof typeof PRODUCTS, qty: number, status: Row["status"], note?: Text): Row {
  const base = opp(id, "supply", product, "bandar", qty, 72, status);
  return {
    ...base,
    tab,
    note,
    cells: { ...base.cells, offers: { num: tab === "active" ? 4 : 0 } },
    actions: tab === "corrections" ? [{ label: L("اصلاح و ارسال دوباره", "Correct and resend"), primary: true, form: OPPORTUNITY_FORM }] : tab === "drafts" ? [{ label: L("ادامه ویرایش", "Continue editing"), primary: true, form: OPPORTUNITY_FORM }] : [],
  };
}

export const MY_OPPORTUNITIES: CollectionSpec = {
  id: "M03",
  title: L("فرصت‌های من", "My opportunities"),
  intro: L("فرصت‌هایی که شما برگزار می‌کنید. مشاهده یک فرصت به‌معنای اجازه انتشار یا لغو آن نیست.", "Opportunities you organize. Viewing a record does not authorize publishing or cancelling it."),
  tabs: [
    { id: "drafts", label: L("پیش‌نویس", "Drafts") },
    { id: "review", label: L("در انتظار بررسی", "Awaiting review") },
    { id: "corrections", label: L("نیازمند اصلاح", "Corrections") },
    { id: "active", label: L("فعال", "Active") },
    { id: "ended", label: L("پایان‌یافته", "Ended") },
    { id: "cancelled", label: L("لغوشده", "Cancelled") },
  ],
  search: L("جستجو در فرصت‌های من", "Search my opportunities"),
  columns: [
    { id: "id", label: L("شناسه", "ID") },
    { id: "product", label: L("محصول", "Product") },
    { id: "qty", label: L("مقدار", "Quantity"), numeric: true },
    { id: "offers", label: L("پیشنهادها", "Offers"), numeric: true },
    { id: "deadline", label: L("مهلت", "Deadline"), numeric: true },
  ],
  rows: [
    mine("OPP-SYN-201", "drafts", "gasoil", 900, T("neutral", "پیش‌نویس", "Draft")),
    mine("OPP-SYN-202", "review", "bitumen", 1500, T("info", "در انتظار بررسی", "Awaiting review")),
    mine("OPP-SYN-203", "corrections", "base", 600, T("warning", "نیازمند اصلاح", "Correction needed"), L("کارشناس: محل تحویل با مشخصات انبار مطابقت ندارد.", "Reviewer: the delivery point does not match the storage details.")),
    mine("OPP-SYN-204", "active", "naphtha", 2200, T("success", "فعال", "Active")),
    mine("OPP-SYN-205", "active", "sulfur", 4000, T("success", "فعال", "Active")),
    mine("OPP-SYN-206", "ended", "gasoil", 1000, T("neutral", "پایان‌یافته", "Ended")),
    mine("OPP-SYN-207", "cancelled", "bitumen", 700, T("error", "لغوشده", "Cancelled")),
  ],
  create: { label: L("ایجاد فرصت", "Create opportunity"), form: OPPORTUNITY_FORM },
  emptyTitle: L("هنوز فرصتی ایجاد نکرده‌اید", "You have not created an opportunity yet"),
  emptyBody: L("با «ایجاد فرصت» اولین فرصت خود را ثبت کنید.", "Use “Create opportunity” to record your first one."),
};

/* M04 My Offers */

function offer(id: string, tab: string, product: keyof typeof PRODUCTS, qty: number, price: number, status: Row["status"]): Row {
  return {
    id,
    tab,
    title: L(`${PRODUCTS[product].fa} · ${id}`, `${PRODUCTS[product].en} · ${id}`),
    cells: { id: { ltr: id }, product: PRODUCTS[product], qty: ton(qty), price: rial(price), submitted: { date: at(-30) } },
    status,
    facts: [
      { label: L("شناسه پیشنهاد", "Offer ID"), value: { ltr: id } },
      { label: L("فرصت", "Opportunity"), value: { ltr: "OPP-SYN-101" } },
      { label: L("مقدار پیشنهادی", "Offered quantity"), value: ton(qty) },
      { label: L("قیمت واحد", "Unit price"), value: rial(price) },
      { label: L("زمان ثبت", "Submitted"), value: { date: at(-30) } },
      { label: L("نتیجه", "Result"), value: tab === "results" ? status.label : L("هنوز اعلام نشده", "Not announced yet") },
    ],
    timeline: [
      { date: at(-30), text: L("پیشنهاد ثبت شد", "Offer submitted") },
      ...(tab === "results" ? [{ date: at(-2), text: L("نتیجه از سوی سامانه اعلام شد", "Result announced by the platform") }] : []),
    ],
    note: L("تخصیص فقط از سوی سامانه اعلام می‌شود و از رتبه یا زمان‌سنج استنباط نمی‌شود.", "Allocation is announced only by the platform; it is never inferred from rank or a timer."),
    actions: tab === "active" ? [{ label: L("ویرایش پیشنهاد", "Edit offer"), primary: true, form: OFFER_FORM }] : [],
  };
}

export const MY_OFFERS: CollectionSpec = {
  id: "M04",
  title: L("پیشنهادهای من", "My offers"),
  intro: L("پیگیری پیشنهادهای ثبت‌شده و نتایج اعلام‌شده.", "Follow the offers you submitted and their announced results."),
  tabs: [{ id: "active", label: L("فعال", "Active") }, { id: "pending", label: L("در انتظار نتیجه", "Awaiting result") }, { id: "results", label: L("نتایج", "Results") }],
  search: L("جستجو در پیشنهادها", "Search offers"),
  columns: [
    { id: "id", label: L("شناسه", "ID") },
    { id: "product", label: L("محصول", "Product") },
    { id: "qty", label: L("مقدار", "Quantity"), numeric: true },
    { id: "price", label: L("قیمت واحد", "Unit price"), numeric: true },
    { id: "submitted", label: L("زمان ثبت", "Submitted"), numeric: true },
  ],
  rows: [
    offer("OFR-SYN-301", "active", "gasoil", 600, 412_000_000, T("info", "فعال", "Active")),
    offer("OFR-SYN-302", "pending", "bitumen", 1000, 285_500_000, T("info", "در انتظار نتیجه", "Awaiting result")),
    offer("OFR-SYN-303", "results", "base", 300, 530_000_000, T("success", "تخصیص یافته", "Allocated")),
    offer("OFR-SYN-304", "results", "naphtha", 800, 377_000_000, T("info", "ذخیره", "Reserve")),
    offer("OFR-SYN-305", "results", "sulfur", 1200, 98_000_000, T("neutral", "تخصیص نیافت", "Not allocated")),
  ],
  emptyTitle: L("پیشنهادی ثبت نکرده‌اید", "You have not submitted an offer"),
  emptyBody: L("پیشنهادهای شما پس از ثبت اینجا نمایش داده می‌شوند.", "Your offers appear here once submitted."),
};

/* M05 My Transactions */

function trx(id: string, tab: string, product: keyof typeof PRODUCTS, qty: number, status: Row["status"]): Row {
  return {
    id,
    tab,
    title: L(`${PRODUCTS[product].fa} · ${id}`, `${PRODUCTS[product].en} · ${id}`),
    cells: { id: { ltr: id }, product: PRODUCTS[product], qty: ton(qty), counterparty: L("شرکت نمونه بازرگانی کاسپین", "Sample Caspian Trading Co."), updated: { date: at(-8) } },
    status,
    facts: [
      { label: L("شناسه", "Reference"), value: { ltr: id } },
      { label: L("طرف معامله", "Counterparty"), value: L("شرکت نمونه بازرگانی کاسپین", "Sample Caspian Trading Co.") },
      { label: L("مقدار تخصیص‌یافته", "Allocated quantity"), value: ton(qty) },
      { label: L("فرصت مرتبط", "Related opportunity"), value: { ltr: "OPP-SYN-103" } },
      { label: L("پیشنهاد مرتبط", "Related offer"), value: { ltr: "OFR-SYN-303" } },
      { label: L("تعهدنامه مرتبط", "Related commitment"), value: { ltr: "CMT-SYN-501" } },
    ],
    timeline: [
      { date: at(-48), text: L("نتیجه رقابت اعلام شد", "Competition result announced") },
      { date: at(-24), text: L("تعهدنامه صادر شد", "Commitment issued") },
      { date: at(-8), text: L("صورتحساب کارمزد صادر شد", "Platform-fee invoice issued") },
    ],
  };
}

export const MY_TRANSACTIONS: CollectionSpec = {
  id: "M05",
  title: L("معاملات من", "My transactions"),
  intro: L("نمای تجمیعی پس از اعلام نتیجه؛ هر ردیف به سوابق مرتبطی پیوند دارد که اجازه مشاهده آن‌ها را دارید.", "An aggregate view after results; each row links to related records you may view."),
  tabs: [{ id: "ongoing", label: L("در جریان", "Ongoing") }, { id: "completed", label: L("تکمیل‌شده", "Completed") }],
  search: L("جستجو در معاملات", "Search transactions"),
  columns: [
    { id: "id", label: L("شناسه", "Reference") },
    { id: "product", label: L("محصول", "Product") },
    { id: "qty", label: L("مقدار", "Quantity"), numeric: true },
    { id: "counterparty", label: L("طرف معامله", "Counterparty") },
    { id: "updated", label: L("آخرین تغییر", "Last update"), numeric: true },
  ],
  rows: [
    trx("TRX-SYN-401", "ongoing", "base", 300, T("warning", "در انتظار امضا", "Awaiting signature")),
    trx("TRX-SYN-402", "ongoing", "naphtha", 800, T("info", "در انتظار تحویل", "Awaiting delivery")),
    trx("TRX-SYN-403", "completed", "gasoil", 1000, T("success", "تکمیل‌شده", "Completed")),
  ],
  emptyTitle: L("معامله‌ای ندارید", "You have no transactions"),
  emptyBody: L("پس از اعلام نتیجه یک رقابت، معامله اینجا نمایش داده می‌شود.", "A transaction appears here after a competition result."),
};

/* M06 Commitments and contracts */

function cmt(id: string, tab: string, title: Text, hours: number, status: Row["status"], sign = false): Row {
  return {
    id,
    tab,
    title: L(`${title.fa} · ${id}`, `${title.en} · ${id}`),
    cells: { id: { ltr: id }, kind: title, related: { ltr: "TRX-SYN-401" }, deadline: { date: at(hours) } },
    status,
    facts: [
      { label: L("شناسه", "Reference"), value: { ltr: id } },
      { label: L("نوع", "Type"), value: title },
      { label: L("معامله مرتبط", "Related transaction"), value: { ltr: "TRX-SYN-401" } },
      { label: L("مهلت رسمی", "Official deadline"), value: { date: at(hours) } },
    ],
    documents: [L("متن تعهدنامه (PDF)", "Commitment text (PDF)"), L("پیوست مشخصات تحویل", "Delivery specification annex")],
    timeline: [{ date: at(-24), text: L("صادر شد", "Issued") }],
    actions: sign ? [{ label: L("بررسی و امضا", "Review and sign"), primary: true, form: SIGN_FORM }] : [],
  };
}

export const CONTRACTS: CollectionSpec = {
  id: "M06",
  title: L("تعهدات و قراردادها", "Commitments and contracts"),
  intro: L("تعهدات زمان‌دار و قراردادها با مهلت‌های رسمی. فقط اقدام‌هایی نمایش داده می‌شوند که سامانه اجازه داده است.", "Time-bound commitments and contracts with official deadlines. Only server-authorized actions are shown."),
  tabs: [
    { id: "action", label: L("نیازمند اقدام", "Needs action") },
    { id: "signatures", label: L("امضای لازم", "Signature needed") },
    { id: "contracts", label: L("قراردادها", "Contracts") },
    { id: "done", label: L("تکمیل‌شده", "Completed") },
  ],
  search: L("جستجو در تعهدات", "Search commitments"),
  columns: [
    { id: "id", label: L("شناسه", "Reference") },
    { id: "kind", label: L("نوع", "Type") },
    { id: "related", label: L("معامله مرتبط", "Related transaction") },
    { id: "deadline", label: L("مهلت رسمی", "Official deadline"), numeric: true },
  ],
  rows: [
    cmt("CMT-SYN-501", "signatures", L("تعهدنامه معامله", "Transaction commitment"), 20, T("warning", "در انتظار امضا", "Awaiting signature"), true),
    cmt("CMT-SYN-502", "action", L("ارسال برنامه بارگیری", "Loading schedule"), 44, T("warning", "نیازمند اقدام", "Action needed")),
    cmt("CNT-SYN-503", "contracts", L("قرارداد فروش", "Sales contract"), 400, T("success", "فعال", "Active")),
    cmt("CMT-SYN-504", "done", L("تأیید تحویل", "Delivery confirmation"), -10, T("neutral", "تکمیل‌شده", "Completed")),
  ],
  emptyTitle: L("تعهدی ندارید", "You have no commitments"),
  emptyBody: L("تعهدات پس از اعلام نتیجه معامله اینجا نمایش داده می‌شوند.", "Commitments appear here after a transaction result."),
};

/*
 * M07 Financial affairs. Numbers follow the approved format and are invented here: the finance
 * service is their only source. An invoice from before numbering shows its identifier, named as one.
 */

function inv(id: string, tab: string, amount: number, hours: number, status: Row["status"], pay = false): Row {
  const numbered = id.startsWith("INV-");
  return {
    id,
    tab,
    title: numbered ? L(`صورتحساب کارمزد · \u2066${id}\u2069`, `Platform-fee invoice · ${id}`) : L("صورتحساب کارمزد · بدون شماره", "Platform-fee invoice · no number"),
    cells: { id: numbered ? { ltr: id } : L("بدون شماره", "No number"), amount: rial(amount), issued: { date: at(-72) }, due: { date: at(hours) } },
    status,
    facts: [
      { label: numbered ? L("شماره صورتحساب", "Invoice number") : L("شناسه صورتحساب", "Invoice identifier"), value: { ltr: id } },
      { label: L("مبلغ", "Amount"), value: rial(amount) },
      { label: L("تاریخ صدور", "Issued"), value: { date: at(-72) } },
      { label: L("مهلت پرداخت", "Due"), value: { date: at(hours) } },
      { label: L("معامله مرتبط", "Related transaction"), value: { ltr: "TRX-SYN-403" } },
      { label: L("روش پرداخت", "Payment method"), value: L("واریز بانکی و ارسال رسید", "Bank transfer and receipt") },
    ],
    documents: [L("صورتحساب کارمزد (PDF)", "Platform-fee invoice (PDF)")],
    timeline: [{ date: at(-72), text: L("صورتحساب صادر شد", "Invoice issued") }],
    actions: pay ? [{ label: L("ارسال رسید پرداخت", "Send payment receipt"), primary: true, form: RECEIPT_FORM }] : [],
  };
}

export const FINANCE: CollectionSpec = {
  id: "M07",
  title: L("امور مالی", "Financial affairs"),
  intro: L("صورتحساب‌ها، پرداخت‌های در انتظار و وضعیت بررسی رسیدها. کیف پول یا درگاه پرداخت آنلاین در این مرحله وجود ندارد.", "Invoices, pending payments and receipt review status. There is no wallet or online payment gateway at this stage."),
  tabs: [
    { id: "pending", label: L("در انتظار پرداخت", "Awaiting payment") },
    { id: "review", label: L("رسید در بررسی", "Receipt in review") },
    { id: "history", label: L("سابقه پرداخت", "Payment history") },
  ],
  search: L("جستجو در صورتحساب‌ها", "Search invoices"),
  columns: [
    { id: "id", label: L("شماره", "Number") },
    { id: "amount", label: L("مبلغ", "Amount"), numeric: true },
    { id: "issued", label: L("صدور", "Issued"), numeric: true },
    { id: "due", label: L("مهلت", "Due"), numeric: true },
  ],
  rows: [
    inv("INV-1405-000001", "pending", 186_000_000, 96, T("info", "صادرشده", "Issued"), true),
    inv("INV-1405-000002", "pending", 91_000_000, 60, T("warning", "تأیید پرداخت لغوشده", "Payment confirmation withdrawn"), true),
    inv("INV-1405-000003", "review", 74_500_000, 30, T("warning", "بدهی ثبت‌شده", "Debt recorded")),
    inv("INV-1405-1000000", "history", 120_000_000, -200, T("success", "تسویه‌شده", "Settled")),
    inv("INV-1404-000417", "history", 52_000_000, -400, T("neutral", "ابطال‌شده", "Voided")),
    inv("00000000-0000-4000-8000-000000000a01", "history", 38_000_000, -900, T("success", "تسویه‌شده", "Settled")),
  ],
  emptyTitle: L("صورتحسابی ندارید", "You have no invoices"),
  emptyBody: L("صورتحساب‌ها پس از معامله اینجا نمایش داده می‌شوند.", "Invoices appear here after a transaction."),
};

/* M08 Notifications */

function note(id: string, tab: string, title: Text, hours: number, unread: boolean, related: string): Row {
  return {
    id,
    tab,
    unread,
    title,
    cells: { title, related: { ltr: related }, time: { date: at(hours) } },
    status: unread ? T("info", "خوانده‌نشده", "Unread") : T("neutral", "خوانده‌شده", "Read"),
    facts: [
      { label: L("زمان", "Time"), value: { date: at(hours) } },
      { label: L("سابقه مرتبط", "Related record"), value: { ltr: related } },
    ],
  };
}

export const NOTIFICATIONS: CollectionSpec = {
  id: "M08",
  title: L("اعلان‌ها", "Notifications"),
  intro: L("همه اعلان‌های حساب شما در یک جا.", "All of your account's notifications in one place."),
  tabs: [{ id: "all", label: L("همه", "All") }, { id: "unread", label: L("خوانده‌نشده", "Unread") }, { id: "activity", label: L("فعالیت مرتبط", "Related activity") }],
  search: L("جستجو در اعلان‌ها", "Search notifications"),
  columns: [
    { id: "title", label: L("اعلان", "Notification") },
    { id: "related", label: L("سابقه مرتبط", "Related record") },
    { id: "time", label: L("زمان", "Time"), numeric: true },
  ],
  rows: [
    note("N1", "unread", L("فرصت تازه‌ای مطابق محصولات شما منتشر شد.", "A new opportunity for your products was published."), -1, true, "OPP-SYN-105"),
    note("N2", "unread", L("نتیجه پیشنهاد OFR-SYN-303 اعلام شد.", "The result of offer OFR-SYN-303 was announced."), -5, true, "OFR-SYN-303"),
    note("N3", "activity", L("صورتحساب INV-1405-000001 صادر شد.", "Invoice INV-1405-000001 was issued."), -26, false, "INV-1405-000001"),
    note("N4", "activity", L("تعهدنامه CMT-SYN-501 منتظر امضای شماست.", "Commitment CMT-SYN-501 awaits your signature."), -30, false, "CMT-SYN-501"),
  ],
  emptyTitle: L("اعلان تازه‌ای ندارید", "No new notifications"),
  emptyBody: L("اعلان‌های جدید اینجا نمایش داده می‌شوند.", "New notifications appear here."),
};

/* M10 Support */

function ticket(id: string, tab: string, subject: Text, status: Row["status"], replies: number): Row {
  return {
    id,
    tab,
    title: subject,
    cells: { id: { ltr: id }, subject, topic: L("احراز هویت", "Verification"), updated: { date: at(-3 - replies) } },
    status,
    facts: [
      { label: L("شماره درخواست", "Request number"), value: { ltr: id } },
      { label: L("موضوع", "Topic"), value: L("احراز هویت", "Verification") },
      { label: L("ثبت", "Opened"), value: { date: at(-50) } },
      { label: L("آخرین پاسخ", "Last reply"), value: { date: at(-3 - replies) } },
    ],
    thread: [
      { own: true, author: L("شما", "You"), date: at(-50), text: L("کد پیامکی برای تأیید شماره همراه به دستم نمی‌رسد.", "The SMS code for my mobile number does not arrive.") },
      ...(replies > 0 ? [{ own: false, author: L("پشتیبانی همسو", "Hamsu support"), date: at(-20), text: L("لطفاً بررسی کنید پیامک‌های تبلیغاتی روی خط شما مسدود نباشد. در صورت تداوم، همین‌جا اطلاع دهید.", "Please check that promotional SMS is not blocked on your line. If it continues, tell us here.") }] : []),
    ],
    actions: tab === "open" ? [{ label: L("پاسخ", "Reply"), primary: true, form: REPLY_FORM }] : [],
  };
}

export const SUPPORT: CollectionSpec = {
  id: "M10",
  title: L("راهنما و پشتیبانی", "Help and support"),
  intro: L("درخواست‌های شما و پاسخ‌های پشتیبانی همسو.", "Your requests and Hamsu support's replies."),
  tabs: [{ id: "open", label: L("باز", "Open") }, { id: "closed", label: L("بسته‌شده", "Closed") }],
  search: L("جستجو در درخواست‌ها", "Search requests"),
  columns: [
    { id: "id", label: L("شماره", "Number") },
    { id: "subject", label: L("عنوان", "Subject") },
    { id: "topic", label: L("موضوع", "Topic") },
    { id: "updated", label: L("آخرین تغییر", "Last update"), numeric: true },
  ],
  rows: [
    ticket("SUP-SYN-701", "open", L("دریافت نشدن کد پیامکی", "SMS code not arriving"), T("info", "پاسخ داده شد", "Answered"), 1),
    ticket("SUP-SYN-702", "open", L("پرسش درباره مدارک شرکت", "Question about company documents"), T("warning", "در انتظار پاسخ پشتیبانی", "Awaiting support"), 0),
    ticket("SUP-SYN-703", "closed", L("تغییر ایمیل حساب", "Changing the account email"), T("neutral", "بسته‌شده", "Closed"), 1),
  ],
  create: { label: L("درخواست جدید", "New request"), form: TICKET_FORM },
  emptyTitle: L("درخواستی ثبت نکرده‌اید", "You have no requests"),
  emptyBody: L("برای کمک، یک درخواست جدید ثبت کنید.", "Open a new request if you need help."),
};

export const COLLECTIONS = {
  M02: MARKETPLACE,
  M03: MY_OPPORTUNITIES,
  M04: MY_OFFERS,
  M05: MY_TRANSACTIONS,
  M06: CONTRACTS,
  M07: FINANCE,
  M08: NOTIFICATIONS,
  M10: SUPPORT,
} as const;
