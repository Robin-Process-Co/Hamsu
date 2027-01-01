const assert = require("assert");
const path = require("path");
const fs = require("fs");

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

const {
  ADMIN_COPY,
  ADMIN_DESTINATIONS,
  ADMIN_GROUPS,
  buildNavTree,
  destinationVisible,
  isDestinationActive,
  normalizePath,
  parentDestination,
} = require("./admin-nav.ts");

const ready = (permissions, isSingletonSuperAdmin) => ({
  status: "ready",
  permissions,
  isSingletonSuperAdmin,
});

function labels(context) {
  const tree = buildNavTree(context);
  return [tree.home.label, ...tree.groups.flatMap((group) => group.items.map((item) => item.label))];
}

function hrefs(context) {
  const tree = buildNavTree(context);
  return [tree.home.href, ...tree.groups.flatMap((group) => group.items.map((item) => item.href))];
}

const forbiddenLive = [
  "/support/tickets",
  "/support/non-iranian-identity",
  "/support/deactivate-incomplete",
  "/overview/dashboards",
  "/communications/templates",
  "/communications/providers/sms",
  "/identity/config/providers",
  "/audit/export",
  "/audit/archive",
  "/security/rbac",
  "/login",
  "/setup/password",
  "/setup/totp",
];
for (const href of forbiddenLive) {
  assert.equal(
    ADMIN_DESTINATIONS.some((item) => item.href === href),
    false,
    `route must not be a live destination: ${href}`,
  );
}

assert.equal(ADMIN_GROUPS.length, 8);
assert.deepEqual(
  hrefs(ready([], false)),
  ["/"],
);
assert.deepEqual(labels({ status: "loading" }), ["داشبورد"]);
assert.deepEqual(labels({ status: "error" }), ["داشبورد"]);
assert.equal(
  buildNavTree({ status: "error" }).groups.length,
  0,
);

const reportOnly = hrefs(ready(["registration_email_delivery:view"], false));
assert.deepEqual(reportOnly, ["/", "/communications/registration-email-delivery"]);

const smtpOnly = hrefs(ready(["smtp:manage"], false));
assert.deepEqual(smtpOnly, ["/", "/communications/providers/smtp"]);
assert.equal(smtpOnly.includes("/system/external-services/finnotech"), false);

const reportOnlyDoesNotSeeFinnotech = hrefs(ready(["registration_email_delivery:view"], false));
assert.equal(reportOnlyDoesNotSeeFinnotech.includes("/system/external-services/finnotech"), false);

const kycOnly = hrefs(ready(["kyc:decide"], false));
assert.equal(kycOnly.includes("/system/external-services/finnotech"), false);

const finnotechOnly = hrefs(ready(["finnotech:manage"], false));
assert.deepEqual(finnotechOnly, ["/", "/system/external-services/finnotech"]);

const usersOnly = hrefs(ready(["identity:users:view"], false));
assert.deepEqual(usersOnly, ["/", "/identity/parties"]);
assert.equal(usersOnly.includes("/identity/kyc/queues"), false);

const orgsOnly = hrefs(ready(["identity:organizations:view"], false));
assert.deepEqual(orgsOnly, ["/", "/identity/parties"]);

const kycDecideOnly = hrefs(ready(["kyc:decide"], false));
assert.equal(kycDecideOnly.includes("/identity/parties"), false);
// D-144 amendment: the queue destination needs explicit kyc:queue:view; kyc:decide does not imply it.
assert.equal(kycDecideOnly.includes("/identity/kyc/queues"), false);
assert.equal(hrefs(ready(["kyc:preliminary:review"], false)).includes("/identity/kyc/queues"), false);
const queueOnly = hrefs(ready(["kyc:queue:view"], false));
assert.deepEqual(queueOnly, ["/", "/identity/kyc/queues"]);
const queueTree = buildNavTree(ready(["kyc:queue:view"], false));
assert.equal(
  queueTree.groups.some((group) => group.items.some((item) => item.href.startsWith("/identity/kyc/cases"))),
  false,
);
// A child page leads back to the destination it was opened from, and only when that one may be opened.
const CASE = "/identity/kyc/cases/00000000-0000-4000-8000-000000000001";
assert.equal(parentDestination(CASE, queueTree).href, "/identity/kyc/queues");
assert.equal(parentDestination("/identity/kyc/queues", queueTree), null);
assert.equal(parentDestination("/", queueTree), null);
assert.equal(parentDestination(CASE, buildNavTree(ready(["kyc:decide"], false))), null);

const both = hrefs(
  ready(["smtp:manage", "registration_email_delivery:view"], false),
);
assert.deepEqual(both, [
  "/",
  "/communications/registration-email-delivery",
  "/communications/providers/smtp",
]);
assert.equal(both.includes("/security/permissions"), false);
assert.equal(both.includes("/system/external-services/finnotech"), false);

const grants = hrefs(ready([], true));
assert.deepEqual(grants, ["/", "/identity/privacy-requests", "/identity/category-corrections", "/identity/test-accounts", "/identity/identity-tests", "/security/permissions", "/security/approvals", "/system/dead-letters"]);

const all = hrefs(
  ready(["registration_email_delivery:view", "smtp:manage", "finnotech:manage"], true),
);
assert.deepEqual(all, [
  "/",
  "/identity/privacy-requests",
  "/identity/category-corrections",
  "/identity/test-accounts",
  "/identity/identity-tests",
  "/communications/registration-email-delivery",
  "/communications/providers/smtp",
  "/security/permissions",
  "/security/approvals",
  "/system/external-services/finnotech",
  "/system/dead-letters",
]);

// D-149, D-191, D-192: each marketplace screen appears only with the key its own read needs, whoever asks.
assert.deepEqual(hrefs(ready(["catalog:view"], false)), ["/", "/marketplace/catalog"]);
assert.deepEqual(hrefs(ready(["catalog:manage", "catalog:publish", "opportunity_document:review"], true)), ["/", "/identity/privacy-requests", "/identity/category-corrections", "/identity/test-accounts", "/identity/identity-tests", "/security/permissions", "/security/approvals", "/system/dead-letters"]);
assert.equal(buildNavTree(ready(["catalog:view"], false)).groups.find((group) => group.items.some((item) => item.href === "/marketplace/catalog")).id, "marketplace");
assert.deepEqual(hrefs(ready(["opportunity:review"], false)), ["/", "/marketplace/opportunities"]);
assert.deepEqual(hrefs(ready(["competition:monitor"], false)), ["/", "/marketplace/competitions"]);
// D-323: reading opens the list; a note or an extension alone does not.
assert.deepEqual(hrefs(ready(["result_confirmation:view"], false)), ["/", "/marketplace/result-confirmations"]);
assert.deepEqual(hrefs(ready(["result_confirmation:review", "result_confirmation:extend"], false)), ["/"]);
assert.equal(parentDestination("/marketplace/result-confirmations/synthetic", buildNavTree(ready(["result_confirmation:view"], false))).href, "/marketplace/result-confirmations");
assert.deepEqual(hrefs(ready(["opportunity:cancel", "opportunity:approve", "opportunity:reject", "competition:view", "offer:invalidate"], false)), ["/"]);

// D-071: the audit records need their own key, the Super Admin's session included.
assert.deepEqual(hrefs(ready(["audit:view"], false)), ["/", "/audit/search"]);
assert.deepEqual(hrefs(ready(["audit:export"], true)), ["/", "/identity/privacy-requests", "/identity/category-corrections", "/identity/test-accounts", "/identity/identity-tests", "/security/permissions", "/security/approvals", "/system/dead-letters"]);
assert.deepEqual(hrefs(ready(["audit:view"], true)), ["/", "/identity/privacy-requests", "/identity/category-corrections", "/identity/test-accounts", "/identity/identity-tests", "/security/permissions", "/security/approvals", "/audit/search", "/system/dead-letters"]);
// D-206.
assert.deepEqual(hrefs(ready(["system_monitoring:view"], false)), ["/", "/system/malware-scanner"]);
// D-347: reading opens the list; writing or publishing alone does not.
assert.deepEqual(hrefs(ready(["legal_text:view"], false)), ["/", "/system/legal-documents"]);
assert.deepEqual(hrefs(ready(["legal_text:manage", "legal_text:publish"], false)), ["/"]);
assert.equal(parentDestination("/system/legal-documents/terms", buildNavTree(ready(["legal_text:view"], false))).href, "/system/legal-documents");

// D-350: the Super Admin only, whatever keys somebody else holds.
assert.equal(hrefs(ready(["kyc:queue:view", "kyc:decide", "identity:users:view"], false)).includes("/identity/privacy-requests"), false);
assert.equal(parentDestination("/identity/privacy-requests/synthetic", buildNavTree(ready([], true))).href, "/identity/privacy-requests");

// D-348 item 2: the same.
assert.equal(hrefs(ready(["kyc:queue:view", "kyc:decide", "identity:users:view"], false)).includes("/identity/category-corrections"), false);
assert.equal(parentDestination("/identity/category-corrections/synthetic", buildNavTree(ready([], true))).href, "/identity/category-corrections");

// D-362: the same.
assert.equal(hrefs(ready(["kyc:queue:view", "kyc:decide", "identity:users:view"], false)).includes("/identity/test-accounts"), false);
assert.equal(parentDestination("/identity/test-accounts/synthetic", buildNavTree(ready([], true))).href, "/identity/test-accounts");

// The limited time for a real identity check: the same.
assert.equal(hrefs(ready(["kyc:queue:view", "kyc:decide", "identity:users:view"], false)).includes("/identity/identity-tests"), false);

// D-208: the same.
assert.equal(hrefs(ready(["system_monitoring:view", "config:view", "opportunity:review"], false)).includes("/system/dead-letters"), false);

// D-318, D-356: either key opens the page, and being the Super Admin alone does not.
for (const key of ["kyc:evidence_policy:prepare", "kyc:evidence_policy:approve"]) assert.deepEqual(hrefs(ready([key], false)), ["/", "/identity/evidence-policies"]);
assert.equal(hrefs(ready(["kyc:queue:view", "kyc:decide"], true)).includes("/identity/evidence-policies"), false);
assert.equal(parentDestination("/identity/evidence-policies/2", buildNavTree(ready(["kyc:evidence_policy:prepare"], false))).href, "/identity/evidence-policies");

const revoked = hrefs(ready(["smtp:manage"], false));
assert.equal(revoked.includes("/communications/registration-email-delivery"), false);

const superWithoutKeys = buildNavTree(ready([], true));
assert.equal(
  superWithoutKeys.groups.some((group) =>
    group.items.some((item) => item.href === "/communications/providers/smtp"),
  ),
  false,
);
assert.equal(
  superWithoutKeys.groups.some((group) =>
    group.items.some((item) => item.href === "/system/external-services/finnotech"),
  ),
  false,
);

const tree = buildNavTree(
  ready(["smtp:manage", "registration_email_delivery:view"], true),
);
assert.equal(tree.groups[0].id, "identity");
// Without a key of the identity group, only what the Super Admin has by position.
assert.deepEqual(tree.groups[0].items.map((item) => item.href), ["/identity/privacy-requests", "/identity/category-corrections", "/identity/test-accounts", "/identity/identity-tests"]);
assert.equal(tree.groups.some((group) => group.id === "overview"), false);
assert.equal(tree.groups[1].id, "communications");
assert.equal(tree.groups[2].id, "security");
assert.deepEqual(tree.groups.find((group) => group.id === "system").items.map((item) => item.href), ["/system/dead-letters"]);

const treeWithFinnotech = buildNavTree(
  ready(["smtp:manage", "registration_email_delivery:view", "finnotech:manage"], true),
);
assert.equal(treeWithFinnotech.groups.find((group) => group.id === "system").items[0].href, "/system/external-services/finnotech");

assert.equal(isDestinationActive("/", "/"), true);
assert.equal(isDestinationActive("/communications/providers/smtp", "/"), false);
assert.equal(
  isDestinationActive(
    "/communications/registration-email-delivery",
    "/communications/registration-email-delivery",
  ),
  true,
);
assert.equal(
  isDestinationActive(
    "/communications/registration-email-delivery",
    "/communications/providers/smtp",
  ),
  false,
);
assert.equal(
  isDestinationActive("/security/permissions", "/security/permissions"),
  true,
);
assert.equal(isDestinationActive("/security/rbac", "/security/permissions"), false);
assert.equal(
  isDestinationActive("/security/permissions-extra", "/security/permissions"),
  false,
);
assert.equal(normalizePath("/communications/providers/smtp/?q=1"), "/communications/providers/smtp");

assert.equal(
  isDestinationActive("/system/external-services/finnotech", "/system/external-services/finnotech"),
  true,
);

const permissionItem = ADMIN_DESTINATIONS.find((item) => item.href === "/security/permissions");
assert.equal(permissionItem.access.type, "singletonSuperAdmin");
assert.equal(destinationVisible(permissionItem, ready(["smtp:manage"], false)), false);
assert.equal(destinationVisible(permissionItem, { status: "loading" }), false);
assert.equal(destinationVisible(permissionItem, { status: "error" }), false);

const shell = fs.readFileSync(path.join(__dirname, "../components/AdminShell.tsx"), "utf8");
const landing = fs.readFileSync(
  path.join(__dirname, "../components/dashboard/OperationalLanding.tsx"),
  "utf8",
);
assert.equal(shell.includes("smtp:manage"), false);
assert.equal(shell.includes("/security/rbac"), false);
assert.equal(landing.includes("smtp:manage"), false);
assert.equal(landing.includes("ADMIN_COPY.accessEmpty"), true);
assert.equal(shell.includes("ADMIN_COPY.accessError"), true);
assert.equal(landing.includes("ADMIN_COPY.accessError"), true);
assert.equal(landing.indexOf("accessHeading") < landing.indexOf("accessError"), true);
assert.equal(ADMIN_COPY.accessEmpty, "در حال حاضر بخش دیگری برای حساب شما فعال نیست.");
assert.equal(ADMIN_COPY.accessError, "دریافت اطلاعات دسترسی‌ها ممکن نشد.");

console.log("admin-nav.test.cjs: ok");

// TASK 12B display labels (admin-menu.md 2026-12-21 amendment): ids and routes are unchanged.
const displayLabels = Object.fromEntries(ADMIN_DESTINATIONS.map((item) => [item.id, item.label]));
assert.equal(displayLabels.home, "داشبورد");
assert.equal(displayLabels["kyc-queues"], "بررسی پرونده‌ها");
assert.equal(displayLabels.smtp, "تنظیمات ایمیل");
assert.equal(displayLabels["registration-email-delivery"], "گزارش ارسال ایمیل");
assert.equal(displayLabels["permission-grants"], "مدیریت مجوزها");
assert.equal(displayLabels.finnotech, "سرویس‌های فینوتک");
const groupLabels = Object.fromEntries(ADMIN_GROUPS.map((group) => [group.id, group.label]));
assert.equal(groupLabels.identity, "کاربران و احراز هویت");
assert.equal(groupLabels.communications, "ارتباطات");
assert.equal(groupLabels.security, "امنیت و دسترسی");
assert.equal(groupLabels.system, "تنظیمات سامانه");
// Live sidebar labels carry no Latin technical terms.
for (const destination of ADMIN_DESTINATIONS) {
  assert.equal(/[A-Za-z]/.test(destination.label), false, destination.label);
}
for (const id of ["identity", "communications", "security", "system"]) {
  assert.equal(/[A-Za-z]/.test(groupLabels[id]), false, groupLabels[id]);
}

// Contextual help: plain words for people, no permission keys, decision numbers or codes.
const { ADMIN_HELP, helpFor } = require("./admin-help.ts");
for (const page of ADMIN_HELP) {
  const text = JSON.stringify([page.purpose, page.topics]);
  assert.equal(/[a-z]+:[a-z]|D-\d|[A-Z_]{6,}/.test(text), false, page.path);
}
assert.equal(helpFor("/").path, "/");
assert.equal(helpFor(CASE).path, "/identity/kyc/cases");
assert.equal(helpFor("/identity/kyc/queues/").path, "/identity/kyc/queues");
assert.equal(helpFor("/no-such-page"), null);
for (const id of ["sms-providers", "message-templates", "recipients", "incident-log", "delivery-log", "audit-search", "malware-scanner", "dead-letters", "approval-mode", "legal-documents", "confirmation-reviews", "privacy-requests", "category-corrections", "test-accounts", "identity-tests", "evidence-policies"]) {
  const { href } = ADMIN_DESTINATIONS.find((item) => item.id === id);
  assert.equal(helpFor(href).path, href);
}
