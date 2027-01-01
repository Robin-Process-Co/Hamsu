const assert = require("assert");
const fs = require("fs");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { communicationsRoute } = require("./communications-command.ts");
const rbac = require("./admin-rbac.ts");
const id = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";

// Every route of the service has the same key and sensitivity here: the two lists cannot drift.
const controller = fs.readFileSync(path.join(__dirname, "../../../services/notification-service/src/http/admin.controller.ts"), "utf8");
const found = [...controller.matchAll(/@(Get|Post)\("([^"]+)"\)[\s\S]*?(?:operator|caller)\(req, "([a-z_]+:[a-z_]+)"(, \{ sensitive: true \})?\)/g)];
assert.ok(found.length >= 29, `only ${found.length} routes read`);
for (const [, verb, route, permission, sensitive] of found) {
  const sample = route.replace(/:key/, "config.sync_stale").replace(/:channel/, "sms").replace(/:\w+/g, id);
  const relayed = communicationsRoute(verb.toUpperCase(), sample);
  assert.ok(relayed, `not relayed: ${verb} ${route}`);
  assert.strictEqual(relayed.permission, permission, route);
  assert.strictEqual(relayed.sensitive, !!sensitive, route);
  // The two disruption keys (D-325) have no grant page, so they stay out of the grantable communication keys.
  const withoutPage = ["confirmation_disruption:report", "confirmation_disruption:validate"];
  assert.ok(rbac.COMMUNICATION_PERMISSIONS.includes(permission) || withoutPage.includes(permission), permission);
}
for (const bad of ["../internal/v1/ops/status", "incidents/", "contacts/x/active", "support/policy/publish/x", ""]) {
  assert.strictEqual(communicationsRoute("POST", bad), null, bad);
}
assert.strictEqual(communicationsRoute("DELETE", "contacts"), null);
console.log("communications-command tests passed");
