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
  ["/"],
);

const sa = visibleAdminNavItems({
  permissions: ["smtp:manage", "registration_email_delivery:view"],
  isSuperAdmin: true,
});
assert.deepEqual(
  sa.map((i) => i.href),
  [
    "/",
    "/communications/providers/smtp",
    "/communications/registration-email-delivery",
    "/security/permissions",
  ],
);
assert.equal(sa.find((i) => i.href === "/").label, "داشبورد");
assert.equal(sa.find((i) => i.href === "/").labelEn, "Dashboard");
assert.equal(
  sa.find((i) => i.href === "/communications/providers/smtp").label,
  "تنظیمات SMTP",
);
assert.equal(
  sa.find((i) => i.href === "/communications/providers/smtp").labelEn,
  "SMTP settings",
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
// Live shell omits empty IA groups (no planned-note filler).
assert.ok(shellGroups.length < ADMIN_NAV_GROUPS.length);
assert.equal(
  shellGroups.every((g) => g.items.length > 0),
  true,
);
assert.equal(
  shellGroups.some((g) => g.groupId === "identity"),
  false,
);
assert.ok(
  shellGroups.some(
    (g) => g.groupId === "communications" && g.items.some((i) => i.href.includes("smtp")),
  ),
);
assert.equal("plannedNote" in shellGroups[0], false);

const homeOnly = groupedAdminNavShell({
  permissions: [],
  isSuperAdmin: false,
});
assert.deepEqual(
  homeOnly.map((g) => g.groupId),
  ["overview"],
);
assert.deepEqual(
  homeOnly[0].items.map((i) => i.href),
  ["/"],
);

assert.equal(isAdminNavActive("/", "/"), true);
assert.equal(isAdminNavActive("/communications/providers/smtp", "/"), false);
assert.equal(
  isAdminNavActive(
    "/communications/providers/smtp",
    "/communications/providers/smtp",
  ),
  true,
);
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
assert.equal(shell.includes("plannedNote"), false);
assert.equal(shell.includes("هنوز مقصد زنده‌ای"), false);

const navCss = fs.readFileSync(
  path.join(__dirname, "../components/AdminShell.module.css"),
  "utf8",
);
assert.equal(navCss.includes("navPlanned"), false);

console.log("admin-nav.test.cjs: ok");
