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

const { GRANTABLE_PERMISSION_KEYS, FINNOTECH_MANAGE, SMTP_MANAGE, REGISTRATION_EMAIL_DELIVERY_VIEW } =
  require("./admin-rbac.ts");

assert.equal(FINNOTECH_MANAGE, "finnotech:manage");
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("finnotech:manage"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("smtp:manage"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("registration_email_delivery:view"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("identity:users:view"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("identity:organizations:view"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("kyc:queue:view"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("kyc:preliminary:review"), true);
assert.equal(GRANTABLE_PERMISSION_KEYS.includes("kyc:decide"), false);
assert.equal(SMTP_MANAGE, "smtp:manage");
assert.equal(REGISTRATION_EMAIL_DELIVERY_VIEW, "registration_email_delivery:view");


const api = fs.readFileSync(path.join(__dirname, "../pages/api/system/finnotech.ts"), "utf8");
const check = fs.readFileSync(path.join(__dirname, "../pages/api/system/finnotech/check.ts"), "utf8");
const guard = fs.readFileSync(path.join(__dirname, "finnotech-api-guard.ts"), "utf8");
// Every Finnotech route goes through the one guard: finnotech:manage, HTTPS + CSRF on mutations.
assert.equal(guard.includes("requireExplicitPermission(session, FINNOTECH_MANAGE)"), true);
assert.equal(guard.includes("adminMutationOriginAllowed"), true);
assert.equal(guard.includes("SECURE_CHANNEL_REQUIRED"), true);
for (const route of ["finnotech.ts", "finnotech/check.ts", "finnotech/token.ts", "finnotech/history.ts", "finnotech/rollback.ts"]) {
  const source = fs.readFileSync(path.join(__dirname, "../pages/api/system", route), "utf8");
  assert.equal(source.includes("guardFinnotechRequest(req, res"), true, `${route} must use the guard`);
  assert.equal(source.includes("smtp:manage"), false);
  assert.equal(source.includes("kyc:decide"), false);
}
assert.equal(fs.readFileSync(path.join(__dirname, "../pages/api/system/finnotech/history.ts"), "utf8").includes('"audit:view"'), true);
assert.equal(api.includes("guardFinnotechRequest(req, res, { mutation: req.method === \"PUT\" })"), true);
assert.equal(check.includes("facility:shahkar:get") || check.includes("FINNOTECH_VERIFIED_SCOPES"), true);
assert.equal(check.includes("refresh"), false);
// Confidential values never come from the environment or files: Vault only.
const store = fs.readFileSync(path.join(__dirname, "finnotech-settings.ts"), "utf8");
assert.equal(store.includes("FINNOTECH_SETTINGS_PATH"), false);
assert.equal(store.includes("FINNOTECH_CLIENT_SECRET_PATH"), false);
assert.equal(store.includes("createVaultKvClient"), true);

const page = fs.readFileSync(
  path.join(__dirname, "../pages/system/external-services/finnotech.tsx"),
  "utf8",
);
assert.equal(page.includes("تنظیمات فینوتک"), true);
// Prepared adapters are shown as optional services, never as an applicant requirement.
assert.equal(page.includes("identificationInquiry"), true);
assert.equal(page.includes("kyc:ocr-verification:post"), true);
assert.equal(page.includes("/identity/config/providers"), false);
assert.equal(page.includes("localStorage"), false);
assert.equal(page.includes("sessionStorage"), false);
assert.equal(fs.existsSync(path.join(__dirname, "../pages/identity/config/providers.tsx")), false);

const smtpApi = fs.readFileSync(path.join(__dirname, "../pages/api/communications/smtp.ts"), "utf8");
assert.equal(smtpApi.includes("SMTP_MANAGE"), true);
assert.equal(smtpApi.includes("FINNOTECH_MANAGE"), false);

const reportApi = fs.readFileSync(
  path.join(__dirname, "../pages/api/communications/registration-email-delivery.ts"),
  "utf8",
);
assert.equal(reportApi.includes("REGISTRATION_EMAIL_DELIVERY_VIEW"), true);
assert.equal(reportApi.includes("FINNOTECH_MANAGE"), false);

const gate = fs.readFileSync(path.join(__dirname, "admin-permission-gate.ts"), "utf8");
assert.equal(gate.includes("PERMISSION_LOOKUP_FAILED"), true);
assert.equal(gate.includes("sessionHasPermission"), true);

const matrix = fs.readFileSync(
  path.join(__dirname, "../../../Docs/admin-kyc-permission-matrix.md"),
  "utf8",
);
assert.equal(matrix.includes("/system/external-services/finnotech"), true);
assert.equal(
  matrix.includes("| Provider enablement settings | `/identity/config/providers` | Singleton Super Admin |"),
  false,
);

console.log("finnotech-admin-policy.test.cjs: ok");

// The provider's Persian name is «فینوتک»: no text of the panel may break it into two words.
for (const entry of fs.readdirSync(path.join(__dirname, ".."), { recursive: true })) {
  if (!/\.tsx?$/.test(entry)) continue;
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", entry), "utf8"), /فین[\s\u200c]*تک/, `wrong provider name in ${entry}`);
}
