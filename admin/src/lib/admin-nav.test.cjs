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
  buildBreadcrumbs,
  destinationVisible,
  headerContextLabel,
  destinationMatches,
  isDestinationActive,
  normalizePath,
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
  "/audit/search",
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
assert.deepEqual(labels({ status: "loading" }), ["صفحه اصلی پنل"]);
assert.deepEqual(labels({ status: "error" }), ["صفحه اصلی پنل"]);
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
assert.deepEqual(grants, ["/", "/identity/kyc/queues", "/security/permissions"]);

// D-144: queue access is singleton-only; kyc:decide alone does not show the queue.
assert.equal(hrefs(ready(["kyc:decide"], false)).includes("/identity/kyc/queues"), false);
assert.equal(
  ADMIN_DESTINATIONS.some((item) => item.href.startsWith("/identity/kyc/cases")),
  false,
  "case workspace must not be a standalone sidebar item",
);
const kycQueue = ADMIN_DESTINATIONS.find((item) => item.id === "kyc-queues");
assert.equal(destinationMatches("/identity/kyc/cases/00000000-0000-4000-8000-000000000001", kycQueue), true);
assert.equal(destinationMatches("/identity/kyc/queues", kycQueue), true);
assert.equal(destinationMatches("/identity/kyc/casesx", kycQueue), false);
for (const proposed of [
  "/identity/kyc/foreign-identity",
  "/identity/kyc/foreign-mobile",
  "/identity/kyc/representatives",
  "/identity/kyc/checklists",
  "/identity/config/providers",
]) {
  assert.equal(ADMIN_DESTINATIONS.some((item) => item.href === proposed), false, proposed);
}

const all = hrefs(
  ready(["registration_email_delivery:view", "smtp:manage", "finnotech:manage"], true),
);
assert.deepEqual(all, [
  "/",
  "/identity/kyc/queues",
  "/communications/registration-email-delivery",
  "/communications/providers/smtp",
  "/security/permissions",
  "/system/external-services/finnotech",
]);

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
assert.equal(tree.groups.some((group) => group.id === "overview"), false);
assert.equal(tree.groups[0].id, "identity");
assert.deepEqual(tree.groups[0].items.map((item) => item.id), ["kyc-queues"]);
assert.equal(tree.groups[1].id, "communications");
assert.equal(tree.groups[2].id, "security");
const nonSuperTree = buildNavTree(ready(["smtp:manage", "registration_email_delivery:view"], false));
assert.equal(nonSuperTree.groups.some((group) => group.id === "identity"), false);
assert.equal(
  headerContextLabel("/identity/kyc/cases/00000000-0000-4000-8000-000000000001", tree),
  "هویت، احراز و پشتیبانی",
);
assert.equal(tree.groups.some((group) => group.id === "system"), false);

const treeWithFinnotech = buildNavTree(
  ready(["smtp:manage", "registration_email_delivery:view", "finnotech:manage"], true),
);
assert.equal(treeWithFinnotech.groups.some((group) => group.id === "system"), true);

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

const smtpCrumbs = buildBreadcrumbs("/communications/providers/smtp", tree, "پیکربندی SMTP");
assert.equal(smtpCrumbs[0].href, "/");
assert.equal(smtpCrumbs[1].label, "ارتباطات و ارائه‌دهندگان");
assert.equal(smtpCrumbs[1].href, undefined);
assert.equal(smtpCrumbs[2].current, true);
assert.equal(smtpCrumbs[2].label, "پیکربندی SMTP");
assert.equal(buildBreadcrumbs("/", tree, "صفحه اصلی پنل"), null);

const finnotechCrumbs = buildBreadcrumbs(
  "/system/external-services/finnotech",
  treeWithFinnotech,
  "تنظیمات فین‌تک",
);
assert.equal(finnotechCrumbs[0].href, "/");
assert.equal(finnotechCrumbs[1].label, "پیکربندی سامانه");
assert.equal(finnotechCrumbs[2].label, "سرویس‌های خارجی");
assert.equal(finnotechCrumbs[3].label, "تنظیمات فین‌تک");
assert.equal(finnotechCrumbs[3].current, true);
assert.equal(
  headerContextLabel("/system/external-services/finnotech", treeWithFinnotech),
  "پیکربندی سامانه",
);
assert.equal(
  isDestinationActive("/system/external-services/finnotech", "/system/external-services/finnotech"),
  true,
);

const deniedTree = buildNavTree(ready([], false));
const deniedCrumbs = buildBreadcrumbs(
  "/communications/providers/smtp",
  deniedTree,
  "پیکربندی SMTP",
);
assert.equal(deniedCrumbs.some((crumb) => crumb.label === "ارتباطات و ارائه‌دهندگان"), false);
assert.equal(headerContextLabel("/", tree), ADMIN_COPY.headerHome);
assert.equal(
  headerContextLabel("/security/permissions", tree),
  "امنیت، RBAC و ممیزی",
);
assert.notEqual(headerContextLabel("/", tree), "صفحه اصلی پنل");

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
