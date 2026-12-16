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
  ADMIN_NAV_ITEMS,
  ADMIN_NAV_GROUPS,
  visibleAdminNavItems,
  groupedVisibleAdminNav,
  groupedAdminNavShell,
  isAdminNavActive,
} = require("./admin-nav.ts");

const forbiddenLive = [
  "/support/tickets",
  "/support/non-iranian-identity",
  "/support/deactivate-incomplete",
  "/overview/dashboards",
  "/communications/templates",
  "/communications/providers/sms",
  "/audit/search",
];
for (const href of forbiddenLive) {
  assert.equal(
    ADMIN_NAV_ITEMS.some((i) => i.href === href),
    false,
    `Proposed/Excluded route must not be live nav: ${href}`,
  );
}

assert.deepEqual(
  visibleAdminNavItems({ permissions: [], isSuperAdmin: false }).map((i) => i.href),
  [
    "/",
    "/identity/kyc/queues",
    "/identity/foreign/identity",
    "/identity/foreign/mobile",
    "/identity/representatives",
    "/identity/sla",
  ],
);
assert.equal(
  visibleAdminNavItems({ permissions: [], isSuperAdmin: false }).some(
    (i) => i.href === "/identity/config/providers",
  ),
  false,
);

const sa = visibleAdminNavItems({
  permissions: ["smtp:manage", "registration_email_delivery:view"],
  isSuperAdmin: true,
});
assert.deepEqual(
  sa.map((i) => i.href),
  [
    "/",
    "/identity/kyc/queues",
    "/identity/foreign/identity",
    "/identity/foreign/mobile",
    "/identity/representatives",
    "/identity/config/documents",
    "/identity/config/providers",
    "/identity/sla",
    "/communications/providers/smtp",
    "/communications/registration-email-delivery",
    "/security/permissions",
  ],
);

const grantOnly = visibleAdminNavItems({
  permissions: ["smtp:manage"],
  isSuperAdmin: false,
});
assert.equal(
  grantOnly.some((i) => i.href === "/security/permissions"),
  false,
);
assert.equal(
  grantOnly.some((i) => i.href === "/communications/providers/smtp"),
  true,
);
assert.equal(
  grantOnly.some((i) => i.href === "/communications/registration-email-delivery"),
  false,
);

assert.equal(ADMIN_NAV_GROUPS.length, 8);

const groups = groupedVisibleAdminNav({
  permissions: ["smtp:manage"],
  isSuperAdmin: true,
});
assert.equal(groups[0].groupId, "overview");
assert.ok(groups.some((g) => g.groupId === "security"));
assert.equal(
  groups.some((g) => g.items.length === 0),
  false,
);

const shellGroups = groupedAdminNavShell({
  permissions: ["smtp:manage"],
  isSuperAdmin: true,
});
assert.equal(shellGroups.length, 8);
assert.ok(
  shellGroups.some(
    (g) => g.groupId === "identity" && g.items.some((i) => i.href === "/identity/kyc/queues"),
  ),
);
assert.ok(
  shellGroups.some(
    (g) => g.groupId === "communications" && g.items.some((i) => i.href.includes("smtp")),
  ),
);

assert.equal(isAdminNavActive("/", "/"), true);
assert.equal(isAdminNavActive("/communications/providers/smtp", "/"), false);
assert.equal(
  isAdminNavActive(
    "/communications/registration-email-delivery",
    "/communications/registration-email-delivery",
  ),
  true,
);

const shell = fs.readFileSync(path.join(__dirname, "../components/AdminShell.tsx"), "utf8");
assert.equal(shell.includes("/support/tickets"), false);
assert.equal(shell.includes("اختلافات هویت"), false);

console.log("admin-nav.test.cjs: ok");
