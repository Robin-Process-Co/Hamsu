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

const rbac = fs.readFileSync(path.join(__dirname, "admin-rbac.ts"), "utf8");
assert.equal(rbac.includes("FINNOTECH_MANAGE"), true);
assert.equal(rbac.includes("smtp:manage"), true);

const api = fs.readFileSync(path.join(__dirname, "../pages/api/system/finnotech.ts"), "utf8");
const check = fs.readFileSync(path.join(__dirname, "../pages/api/system/finnotech/check.ts"), "utf8");
assert.equal(api.includes("requireExplicitPermission"), true);
assert.equal(api.includes("FINNOTECH_MANAGE"), true);
assert.equal(api.includes("smtp:manage"), false);
assert.equal(api.includes("kyc:decide"), false);
assert.equal(check.includes("FINNOTECH_MANAGE"), true);
assert.equal(check.includes("facility:shahkar:get") || check.includes("FINNOTECH_VERIFIED_SCOPES"), true);
assert.equal(check.includes("refresh"), false);

const page = fs.readFileSync(
  path.join(__dirname, "../pages/system/external-services/finnotech.tsx"),
  "utf8",
);
assert.equal(page.includes("تنظیمات فین‌تک"), true);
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
