const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: {
    module: "commonjs",
    moduleResolution: "node",
    esModuleInterop: true,
    skipLibCheck: true,
  },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { onDrawerKeydown } = require("./admin-a11y.ts");
const { contrastRatio } = require("./contrast.ts");
const {
  SIDEBAR_COLLAPSED_KEY,
  SIDEBAR_OPEN_GROUPS_KEY,
  readCollapsedPreference,
  readOpenGroups,
  writeCollapsedPreference,
  writeOpenGroups,
  readSidebarScroll,
  writeSidebarScroll,
} = require("./admin-nav-prefs.ts");

function memoryStore(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
  };
}

const store = memoryStore();
writeCollapsedPreference(store, true);
assert.equal(store.data[SIDEBAR_COLLAPSED_KEY], "1");
assert.equal(readCollapsedPreference(store), true);
writeCollapsedPreference(store, false);
assert.equal(store.data[SIDEBAR_COLLAPSED_KEY], "0");
writeOpenGroups(store, ["communications", "security"]);
assert.deepEqual(
  readOpenGroups(store, ["communications", "security", "identity"]),
  ["communications", "security"],
);
assert.equal(store.data[SIDEBAR_OPEN_GROUPS_KEY].includes("smtp:manage"), false);
assert.equal(store.data[SIDEBAR_OPEN_GROUPS_KEY].includes("permission"), false);
writeSidebarScroll(store, 120);
assert.equal(readSidebarScroll(store), 120);
const blocked = {
  getItem() {
    throw new Error("storage blocked");
  },
  setItem() {
    throw new Error("storage blocked");
  },
};
assert.equal(readCollapsedPreference(blocked), false);
assert.deepEqual(readOpenGroups(blocked, ["communications"]), []);
assert.equal(readSidebarScroll(blocked), null);
writeCollapsedPreference(blocked, true);
writeOpenGroups(blocked, ["communications"]);
writeSidebarScroll(blocked, 4);
assert.equal(Object.keys(store.data).some((key) => store.data[key].includes("smtp:manage")), false);
assert.deepEqual(readOpenGroups(memoryStore({ [SIDEBAR_OPEN_GROUPS_KEY]: "{" }), ["communications"]), []);
assert.deepEqual(
  readOpenGroups(memoryStore({ [SIDEBAR_OPEN_GROUPS_KEY]: JSON.stringify({ communications: true }) }), ["communications"]),
  [],
);
assert.deepEqual(
  readOpenGroups(
    memoryStore({ [SIDEBAR_OPEN_GROUPS_KEY]: JSON.stringify(["communications", "not-a-group", "smtp:manage"]) }),
    ["communications", "security"],
  ),
  ["communications"],
);
assert.equal(readCollapsedPreference(memoryStore({ [SIDEBAR_COLLAPSED_KEY]: "yes" })), false);
assert.equal(readCollapsedPreference(memoryStore({ [SIDEBAR_COLLAPSED_KEY]: "0" })), false);
assert.equal(readSidebarScroll(memoryStore({ "hamsu.admin.sidebar.scroll": "-4" })), null);
assert.equal(readSidebarScroll(memoryStore({ "hamsu.admin.sidebar.scroll": "nope" })), null);
const quota = {
  getItem() {
    return null;
  },
  setItem() {
    const error = new Error("quota");
    error.name = "QuotaExceededError";
    throw error;
  },
};
writeCollapsedPreference(quota, true);
writeOpenGroups(quota, ["communications"]);
writeSidebarScroll(quota, 8);
const prefsSource = fs.readFileSync(path.join(__dirname, "admin-nav-prefs.ts"), "utf8");
const accessSource = fs.readFileSync(path.join(__dirname, "use-admin-access.ts"), "utf8");
assert.equal(prefsSource.includes("smtp:manage"), false);
assert.equal(prefsSource.includes("isSuperAdmin"), false);
assert.equal(accessSource.includes("localStorage"), false);
assert.equal(accessSource.includes("sessionStorage"), false);
assert.equal(accessSource.includes("inflight = run.finally"), false);
assert.equal(accessSource.includes("if (inflight === run) inflight = null"), true);

const focused = [];
const items = [{ focus() { focused.push("a"); } }, { focus() { focused.push("b"); } }];
const escape = { key: "Escape", shiftKey: false, preventDefault() { this.defaultPrevented = true; } };
assert.equal(onDrawerKeydown(escape, items[0], items), "close");
assert.equal(escape.defaultPrevented, true);
const tabEnd = { key: "Tab", shiftKey: false, preventDefault() { this.defaultPrevented = true; } };
assert.equal(onDrawerKeydown(tabEnd, items[1], items), "trap");
assert.deepEqual(focused, ["a"]);
const tabStart = { key: "Tab", shiftKey: true, preventDefault() { this.defaultPrevented = true; } };
assert.equal(onDrawerKeydown(tabStart, items[0], items), "trap");
assert.deepEqual(focused, ["a", "b"]);
assert.equal(onDrawerKeydown({ key: "Tab", shiftKey: false, preventDefault() {} }, items[0], items), "none");

const pairs = [
  ["#ffffff", "#0d3547", "white on navy"],
  ["#ffffff", "#006b64", "white on primary"],
  ["#172b36", "#ffffff", "primary text on white"],
  ["#172b36", "#f5f7f9", "primary text on workspace"],
  ["#526570", "#ffffff", "secondary text on white"],
  ["#006b64", "#ffffff", "link on white"],
];
const tokens = fs.readFileSync(path.join(__dirname, "../styles/tokens.css"), "utf8");
for (const hex of ["#0d3547", "#006b64", "#00857d", "#f5f7f9", "#ffffff", "#dce5e9", "#172b36"]) {
  assert.equal(tokens.toLowerCase().includes(hex), true, hex);
}
for (const [fg, bg, name] of pairs) {
  const ratio = contrastRatio(fg, bg);
  console.log(`contrast ${ratio.toFixed(2)}:1 ${name}`);
  assert.ok(ratio >= 4.5, `${name} ${ratio}`);
}

const middleware = fs.readFileSync(path.join(__dirname, "../middleware.ts"), "utf8");
assert.equal(middleware.includes('const SESSION_COOKIE = "hamsu_admin_session"'), true);
assert.equal(middleware.includes('new URL("/login"'), true);
assert.equal(middleware.includes('"/setup/password"'), true);
assert.equal(middleware.includes('"/setup/totp"'), true);
assert.equal(middleware.includes("state !== \"active\""), true);

const access = fs.readFileSync(path.join(__dirname, "use-admin-access.ts"), "utf8");
assert.equal(access.includes('"/login"'), true);
assert.equal(access.includes('"/setup/password"'), true);
assert.equal(access.includes('"/setup/totp"'), true);
assert.equal(access.includes("permissions: []"), true);
assert.equal(access.includes("retrying: true"), true);

const meApi = fs.readFileSync(path.join(__dirname, "../pages/api/auth/me.ts"), "utf8");
assert.equal(meApi.includes("PERMISSION_LOOKUP_FAILED"), true);

const grants = fs.readFileSync(path.join(__dirname, "../pages/api/rbac/grants.ts"), "utf8");
assert.equal(grants.includes("sessionIsSuperAdminSingleton"), true);
const smtpApi = fs.readFileSync(path.join(__dirname, "../pages/api/communications/smtp.ts"), "utf8");
assert.equal(smtpApi.includes("sessionHasPermission"), true);
assert.equal(smtpApi.includes("SMTP_MANAGE"), true);
const reportApi = fs.readFileSync(
  path.join(__dirname, "../pages/api/communications/registration-email-delivery.ts"),
  "utf8",
);
assert.equal(reportApi.includes("REGISTRATION_EMAIL_DELIVERY_VIEW"), true);

const shell = fs.readFileSync(path.join(__dirname, "../components/AdminShell.tsx"), "utf8");
assert.equal(shell.includes("onDrawerKeydown"), true);
assert.equal(shell.includes("aria-expanded"), true);
assert.equal(shell.includes("aria-current"), true);
assert.equal(shell.includes("clearAdminAccess"), true);
assert.equal(shell.includes("SIDEBAR") || shell.includes("writeCollapsedPreference"), true);
assert.equal(shell.includes("access.retrying"), true);
assert.equal(shell.includes("aria-busy={access.retrying}"), true);

const shellCss = fs.readFileSync(path.join(__dirname, "../components/AdminShell.module.css"), "utf8");
// Long names and labels wrap at word boundaries first (TASK 13: no mid-word splits in prose).
assert.match(shellCss, /overflow-wrap: (break-word|anywhere)/);
assert.equal(/\.shell\s*\{[^}]*overflow-x:\s*hidden/.test(shellCss), false, "overflow-x: hidden on .shell breaks the sticky sidebar");
assert.equal(shellCss.includes(".accountPanel .accountName"), true);
assert.equal(shellCss.includes("min-width: min(12rem, calc(100vw - var(--space-8)))"), true);
assert.equal(shellCss.includes("prefers-reduced-motion: reduce"), true);
assert.equal(shellCss.includes("white-space: nowrap"), true);

// Session loss and unknown outcomes (TASK 16): only a proven refusal may be called "not executed".
const { commandOutcome, refusalMessage } = require("./command-outcome.ts");
const OUTCOMES = [
  [200, null, "ok"], [204, null, "ok"],
  [401, "UNAUTHORIZED", "unauthenticated"], [401, "OPERATOR_TOKEN_INVALID", "unauthenticated"],
  [400, "VALIDATION", "refused"], [403, "FORBIDDEN", "refused"], [409, "VERSION_CONFLICT", "refused"], [429, null, "refused"],
  [503, "PERMISSION_LOOKUP_FAILED", "refused"], [503, "MARKET_COMMAND_UNCONFIGURED", "refused"], [503, "IDENTITY_UNAVAILABLE", "refused"],
  // The panel sends both codes only when the command never left it (command-delivery.ts).
  [503, "MARKET_COMMAND_UNAVAILABLE", "refused"], [503, "KYC_COMMAND_UNAVAILABLE", "refused"],
  [409, "OPERATOR_TOKEN_REPLAYED", "unknown"], [401, "COMMAND_AUTH_REQUIRED", "unauthenticated"], [503, "SIGNING_KEYS_STALE", "refused"],
  [504, "COMMAND_OUTCOME_UNKNOWN", "unknown"], [409, "COMMAND_OUTCOME_UNKNOWN", "unknown"], [200, "COMMAND_OUTCOME_UNKNOWN", "unknown"],
  [0, null, "unknown"], [408, null, "unknown"], [500, null, "unknown"], [502, null, "unknown"], [504, null, "unknown"],
];
for (const [status, code, expected] of OUTCOMES) assert.equal(commandOutcome(status, code), expected, `${status} ${code}`);
assert.equal(new Set([403, 409, 429].map(refusalMessage)).size, 3);
assert.equal(refusalMessage(503), null);
for (const name of ["admin-command.ts", "use-admin-access.ts", "use-market-admin.ts"]) {
  const text = fs.readFileSync(path.join(__dirname, name), "utf8");
  assert.equal(/localStorage|sessionStorage|document\.cookie|indexedDB|history\.(push|replace)State/.test(text), false, `${name} must keep typed text in memory only`);
}
// Only forms without a secret may keep typed text after the session ended.
for (const page of ["login/index.tsx", "setup/password.tsx", "setup/totp.tsx", "system/external-services/finnotech.tsx", "communications/providers/smtp.tsx"]) {
  const text = fs.readFileSync(path.join(__dirname, "../pages", page), "utf8");
  assert.equal(text.includes("useKeepsTypedText"), false, `${page} holds secrets and must not keep typed text`);
}
// The low-emphasis button sits on light surfaces (UX-19: its text was white on white).
const buttonCss = fs.readFileSync(path.join(__dirname, "../components/ui/Button.module.css"), "utf8");
assert.match(buttonCss, /\.ghost \{[^}]*color: var\(--action-primary\)/);
assert.ok(contrastRatio("#006b64", "#eef2f5") >= 4.5 && contrastRatio("#004d48", "#e8f5f2") >= 4.5);
// Canonical invoice terms (Decision D-179).
const { INVOICE_STATUS_LABELS, marketErrorLabel } = require("./market-admin-labels.ts");
// The exact codes opportunity-service sends when it refuses an approval (review.ts).
assert.match(marketErrorLabel("START_TIME_NO_LONGER_VALID", 409), /زمان شروع/);
assert.match(marketErrorLabel("DAILY_PUBLICATION_LIMIT_REACHED", 409), /سقف انتشار روزانه/);
assert.deepEqual(["issued", "debt_posted", "settled", "voided"].map((s) => INVOICE_STATUS_LABELS[s]), ["صادرشده", "بدهی ثبت‌شده", "تسویه‌شده", "ابطال‌شده"]);

console.log("admin-shell-behavior.test.cjs: ok");
console.log("integration not executed: unauthenticated browser, incomplete setup browser, direct unauthorized API, Main identity rejection");
