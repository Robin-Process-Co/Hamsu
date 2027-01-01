const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { nextTabIndex, parseTabParam, tabIds } = require("./admin-tabs.ts");

// RTL: ArrowLeft moves to the next tab (visual order), ArrowRight to the previous; both wrap.
assert.equal(nextTabIndex("ArrowLeft", 0, 5, true), 1);
assert.equal(nextTabIndex("ArrowRight", 0, 5, true), 4);
assert.equal(nextTabIndex("ArrowLeft", 4, 5, true), 0);
// LTR mirrors it.
assert.equal(nextTabIndex("ArrowRight", 0, 5, false), 1);
assert.equal(nextTabIndex("ArrowLeft", 0, 5, false), 4);
assert.equal(nextTabIndex("Home", 3, 5, true), 0);
assert.equal(nextTabIndex("End", 1, 5, true), 4);
assert.equal(nextTabIndex("Enter", 1, 5, true), null);
assert.equal(nextTabIndex("ArrowDown", 1, 5, true), null);
assert.equal(nextTabIndex("Home", 0, 0, true), null);
// A disabled tab is passed over in both directions and at the ends.
const enabled = (off) => (index) => !off.includes(index);
assert.equal(nextTabIndex("ArrowLeft", 0, 4, true, enabled([1, 2])), 3);
assert.equal(nextTabIndex("ArrowRight", 3, 4, true, enabled([1, 2])), 0);
assert.equal(nextTabIndex("Home", 2, 4, true, enabled([0])), 1);
assert.equal(nextTabIndex("End", 1, 4, true, enabled([3])), 2);
assert.equal(nextTabIndex("ArrowLeft", 0, 2, true, enabled([0, 1])), null);

// URL state accepts only the page's own tab ids.
const ids = ["connection", "tokens", "services", "sms", "history"];
assert.equal(parseTabParam("tokens", ids, "connection"), "tokens");
assert.equal(parseTabParam("secret", ids, "connection"), "connection");
assert.equal(parseTabParam(["tokens"], ids, "connection"), "connection");
assert.equal(parseTabParam(undefined, ids, "connection"), "connection");
assert.equal(parseTabParam("__proto__", ids, "connection"), "connection");

assert.deepEqual(tabIds("finnotech", "sms"), { tab: "finnotech-tab-sms", panel: "finnotech-panel-sms" });

// The URL hook writes the tab id and nothing else.
const hook = fs.readFileSync(path.join(__dirname, "use-page-tab.ts"), "utf8");
assert.equal(/query(\.[a-zA-Z]+|\[[^\]]*\])\s*=[^=]/.test(hook.replace("query[name] = next", "")), false);
assert.ok(hook.includes('name: "tab" | "group" = "tab"'), "no other name goes into the address");
assert.equal(hook.includes("localStorage") || hook.includes("sessionStorage"), false);

// Pages using the URL hook never place form state in the router.
const finnotech = fs.readFileSync(path.join(__dirname, "../pages/system/external-services/finnotech.tsx"), "utf8");
assert.equal(/router\.(push|replace)\(\s*\{/.test(finnotech), false);
assert.equal(finnotech.includes('role="tab"'), false, "use the shared Tabs component");
assert.ok(finnotech.includes("useUnsavedChangesGuard(dirty)"));
for (const label of ["اتصال", "توکن‌ها", "سرویس‌ها", "پیامک", "تاریخچه"]) {
  assert.ok(finnotech.includes(`"${label}"`), label);
}
assert.equal(finnotech.includes("اسکوپ بررسی اتصال"), false);
assert.ok(finnotech.includes("سرویس مورد بررسی"));
assert.ok(finnotech.includes('support="مدیریت اطلاعات اتصال و سرویس‌های فینوتک"'));
// Audit rows never fall back to the raw action or reason code.
assert.equal(finnotech.includes("?? row.action"), false);
assert.equal(finnotech.includes("?? row.reason"), false);

// No hand-rolled tablists remain in Admin pages.
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}
for (const file of walk(path.join(__dirname, "../pages"))) {
  assert.equal(fs.readFileSync(file, "utf8").includes('role="tablist"'), false, file);
}

// Long record pages are divided into tabs, and what is typed in one of them survives a switch.
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
for (const [file, labels] of [
  ["pages/marketplace/opportunities/[id].tsx", ["کالا و تحویل", "شرایط رقابت", "اسناد پیوست", "سوابق و شناسه‌ها"]],
  ["pages/marketplace/catalog/categories/[id].tsx", ["محصولات و گریدها", "قالب منتشرشده", "پیش‌نویس قالب", "مشخصات دسته"]],
  ["pages/identity/kyc/cases/[caseId].tsx", ["بررسی‌ها", "سابقهٔ تصمیم‌ها"]],
  ["pages/identity/parties/users/[userAccountId].tsx", ["ثبت‌نام و هویت", "احراز هویت", "شرکت‌ها"]],
  ["pages/identity/parties/organizations/[organizationId].tsx", ["اطلاعات ثبت", "احراز شرکت", "افراد مرتبط"]],
  ["pages/communications/recipients.tsx", ["گیرندگان", "گروه‌ها", "مسیر هشدارها"]],
  ["pages/identity/test-accounts/index.tsx", ["جاری", "پایان‌یافته", "افزودن حساب"]],
  ["pages/identity/identity-tests/index.tsx", ["نوبت جاری", "پایان‌یافته", "باز کردن نوبت"]],
  ["pages/identity/evidence-policies/index.tsx", ["نسخه‌ها", "تهیهٔ نسخهٔ تازه"]],
  ["pages/system/dead-letters.tsx", ["رویدادها", "درخواست‌ها"]],
  ["pages/finance/receipts/[invoiceId].tsx", ["رسیدها", "وضعیت پرداخت", "تأیید پرداخت"]],
  ["pages/finance/invoice-settings.tsx", ["صدور صورتحساب", "متن حساب کارمزد", "دلایل رد رسید"]],
  ["pages/communications/sms-providers.tsx", ["سرویس‌دهنده", "اعتبارنامه", "پیامک آزمایشی"]],
]) {
  const text = read(file);
  assert.ok(/usePageTab(<\w+>)?\(/.test(text) && text.includes("<TabPanel"), `${file} keeps its tab in the address and its panels mounted`);
  for (const label of labels) assert.ok(text.includes(`"${label}"`), `${file}: ${label}`);
}
// Leaving any page with typed text warns first; a settings value that is being edited does too.
assert.ok(read("components/AdminShell.tsx").includes("useUnsavedChangesGuard(hasTypedText)"));
assert.ok(read("components/config/ConfigScreen.tsx").includes("useUnsavedChangesGuard(edited || reasonTyped)"));

// Pages whose tabs hold forms of their own mark the edited tab and warn before leaving.
assert.match(read("lib/use-page-tab.ts"), /useUnsavedChangesGuard\(Object\.values\(edited\)/);
for (const file of ["pages/communications/recipients.tsx", "pages/communications/sms-providers.tsx", "pages/identity/test-accounts/index.tsx", "pages/identity/identity-tests/index.tsx", "pages/identity/evidence-policies/index.tsx", "pages/system/dead-letters.tsx", "pages/finance/receipts/[invoiceId].tsx", "pages/finance/invoice-settings.tsx"]) assert.ok(read(file).includes("useEditedTabs()"), file);

// Every page or screen with tabs keeps the open one in the address.
for (const file of [...walk(path.join(__dirname, "../pages")), ...walk(path.join(__dirname, "../components"))]) {
  if (/components[\\/](ui[\\/]Tabs|marketplace[\\/]MarketFilterTabs)\.tsx$/.test(file)) continue; // the component itself, and a filter whose page owns the address
  const text = fs.readFileSync(file, "utf8");
  if (/<Tabs[\s>]/.test(text)) assert.ok(/usePageTab(<[^(]+>)?\(/.test(text), `${file} uses usePageTab`);
}
// The router object changes with every tab: a read that depends on it would be sent, and audited, again.
for (const file of [...walk(path.join(__dirname, "../pages")), ...walk(path.join(__dirname, "../components"))]) {
  const text = fs.readFileSync(file, "utf8");
  if (!/usePageTab/.test(text) && !file.endsWith("message-templates.tsx")) continue;
  assert.doesNotMatch(text, /\}, \[(?:[^\]]*,)?\s*router\s*(?:,[^\]]*)?\]\)/, `${file}: nothing depends on the router`);
}
// A full load that the end of a session forces is announced first, so that no page asks to stay.
for (const file of ["lib/admin-command.ts", "lib/use-admin-access.ts", "pages/identity/kyc/queues.tsx"]) {
  const parts = read(file).split(/window\.location\.(?:assign|replace)\(/);
  for (const before of parts.slice(0, -1)) assert.match(before.slice(-160), /leaveForSession\(\)|clearAdminAccess\(\)/, file);
}

console.log("admin-tabs.test.cjs: ok");
