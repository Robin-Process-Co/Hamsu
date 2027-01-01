/** Invoice settings: what the page may show for certain, and what it sends. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const view = require("./invoice-settings-view.ts");
const { REJECTION_REASONS } = require("./receipt-view.ts");
const { commandOutcome } = require("./command-outcome.ts");

const at = "2027-01-01T08:00:00.000Z";
const issuance = { state: { enabled: false, changedAt: null, changedBy: null }, history: [{ changeId: "c1", enabled: true, previousEnabled: false, actorId: "a", changedAt: at }], enableAvailable: true, testInvoicesOnly: true };
const version = { versionNo: 1, text: "synthetic", testContent: true, enteredBy: "a", enteredAt: at };
const reason = { versionNo: 1, fa: "synthetic", en: null, enteredBy: "a", enteredAt: at };
const items = REJECTION_REASONS.map((code) => ({ code, inForce: null, versions: [] }));

// What cannot be read for certain is not shown at all.
assert.ok(view.parseIssuance(issuance));
for (const change of [{ state: null }, { state: { ...issuance.state, enabled: "false" } }, { state: { ...issuance.state, changedAt: "x" } }, { history: null }, { history: [null] }, { enableAvailable: undefined }, { testInvoicesOnly: undefined }]) {
  assert.equal(view.parseIssuance({ ...issuance, ...change }), null, JSON.stringify(change));
}
assert.ok(view.parseAccountText({ inForce: null, versions: [], testContentOnly: true }));
assert.ok(view.parseAccountText({ inForce: { ...version, text: null }, versions: [version], testContentOnly: false }));
for (const change of [{ inForce: undefined }, { inForce: { ...version, testContent: undefined } }, { versions: [{ ...version, text: 1 }] }, { versions: null }, { testContentOnly: undefined }]) {
  assert.equal(view.parseAccountText({ inForce: version, versions: [version], testContentOnly: true, ...change }), null, JSON.stringify(change));
}
assert.deepEqual(view.parseReasonTexts({ items: [...items].reverse() }).map((item) => item.code), [...REJECTION_REASONS], "the order of the list");
assert.equal(view.parseReasonTexts({ items: items.slice(1) }), null, "a missing reason");
assert.equal(view.parseReasonTexts({ items: [{ ...items[0], inForce: { ...reason, en: undefined } }, ...items.slice(1)] }), null);
for (const parse of [view.parseIssuance, view.parseAccountText, view.parseReasonTexts]) for (const body of [null, {}, [], "text"]) assert.equal(parse(body), null);

// The panel names as the application's own text exactly what the payer's page carries.
for (const language of ["fa", "en"]) {
  const market = JSON.parse(fs.readFileSync(path.join(__dirname, `../../../frontend/public/locales/${language}/market.json`), "utf8"));
  assert.deepEqual(Object.fromEntries(REJECTION_REASONS.map((code) => [code, view.OWN_TEXTS[code][language]])), market.finance.rejection);
}

// Characters that can disguise an account number are refused; line breaks and the Persian ZWNJ are text.
for (const code of [0x09, 0x00ad, 0x200b, 0x200d, 0x200e, 0x202e, 0x2066, 0xfeff]) assert.ok(view.hiddenCharacters(`12${String.fromCharCode(code)}34`), code.toString(16));
assert.equal(view.hiddenCharacters("می\u200cشود\r\nسطر دوم"), null);
assert.deepEqual(Object.keys(view.accountProblems({ text: " \n", invented: false })), ["text", "invented"]);
assert.deepEqual(Object.keys(view.accountProblems({ text: "synthetic", invented: false })), ["invented"]);
assert.deepEqual(view.accountProblems({ text: "synthetic", invented: true }), {});

// An empty field returns that language to the application's own text.
assert.deepEqual(view.reasonBody({ fa: " one\r\ntwo ", en: "  " }, null), { fa: "one\ntwo", en: null, expectedVersionNo: null });

// Every refusal has words, and proves that nothing was changed.
for (const [status, code] of [[503, "FINANCIAL_COMMAND_DISABLED"], [403, "SUPER_ADMIN_ONLY"], [409, "INVOICE_ISSUANCE_PREREQUISITES_OPEN"], [409, "FEE_ACCOUNT_TEXT_CHANGED"], [409, "REASON_TEXT_CHANGED"],
  [409, "FEE_ACCOUNT_TEST_CONTENT_REQUIRED"], [409, "FEE_ACCOUNT_TEST_CONTENT_REFUSED"], [400, "FEE_ACCOUNT_TEXT_INVALID"], [400, "REASON_TEXT_INVALID"]]) {
  assert.equal(commandOutcome(status, code), "refused", code);
  assert.notEqual(view.settingsError(code, status), view.settingsError("SOMETHING_NEW", status), code);
}
assert.match(view.settingsError("SOMETHING_NEW", 418), /418/);

console.log("invoice-settings-view.test.cjs: ok");
