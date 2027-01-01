import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { test } from "../harness";
import { PERMISSIONS, setAdminAuthority, type Permission } from "../../src/admin/authority";
import { commandAuthority } from "../../src/admin/command-authority";
import { AdminController } from "../../src/http/admin.controller";
import { forbidden } from "../../src/infra/errors";

const api = new AdminController();
const operator = randomUUID();
/** A forged identity or permission header must change nothing. */
const req = { method: "POST", headers: { "x-admin-operator-id": operator, "x-admin-permission": PERMISSIONS.join(",") } };

/** Grants exactly one key, like a verified token that holds nothing else. */
const only = (key: Permission | null) => setAdminAuthority({
  authorize: async (_req, wanted) => {
    if (wanted !== key) throw forbidden("FORBIDDEN", "permission required");
    return { operatorId: operator };
  },
});

const calls: [Permission, () => Promise<unknown>][] = [
  ["communications:view", () => api.incidents(req, {})],
  ["communications:view", () => api.contacts(req)],
  ["communications:view", () => api.routes(req)],
  ["communications:view", () => api.templates(req)],
  ["communications:delivery_view", () => api.deliveries(req, {})],
  ["communications:delivery_retry", () => api.retry(req)],
  ["communications:delivery_retry", () => api.acknowledge(req, {})],
  ["communications:recipients_manage", () => api.addContact(req, {})],
  ["communications:recipients_manage", () => api.address(req, randomUUID(), {})],
  ["communications:recipients_manage", () => api.verification(req, randomUUID(), {})],
  ["communications:recipients_manage", () => api.confirm(req, randomUUID(), randomUUID(), {})],
  ["communications:recipients_manage", () => api.activate(req, randomUUID(), {})],
  ["communications:recipients_manage", () => api.addGroup(req, {})],
  ["communications:recipients_manage", () => api.member(req, randomUUID(), {})],
  ["communications:channels_manage", () => api.route(req, {})],
  ["communications:templates_manage", () => api.draft(req, "config.sync_stale", "sms", {})],
  ["communications:templates_publish", () => api.publish(req, "config.sync_stale", "sms", {})],
  ["communications:templates_publish", () => api.setPublication(req, {})],
  ["support:view", () => api.tickets(req)],
  ["support:view", () => api.seen(req, randomUUID(), {})],
  ["support:view", () => api.ticket(req, randomUUID())],
  ["support:assign", () => api.unassigned(req)],
  ["support:assign", () => api.assign(req, randomUUID(), {})],
  ["support:handle", () => api.message(req, randomUUID(), {})],
  ["support:handle", () => api.status(req, randomUUID(), {})],
  ["support:reports_view", () => api.reports(req)],
  ["support:reports_view", () => api.supportFigures(req, {})],
  ["communications:delivery_view", () => api.messageFigures(req, {})],
  ["confirmation_disruption:report", () => api.disruptions(req)],
  ["confirmation_disruption:report", () => api.reportDisruption(req, {})],
  ["confirmation_disruption:validate", () => api.pendingDisruptions(req)],
  ["confirmation_disruption:validate", () => api.validateDisruption(req, randomUUID(), {})],
  ["confirmation_disruption:validate", () => api.rejectDisruption(req, randomUUID(), {})],
];

test("admin: without a bound verifier every operation is refused, whatever the headers say", async () => {
  setAdminAuthority(null);
  for (const [, call] of calls) await assert.rejects(call(), /not available/);
});

test("admin: each operation needs its own key", async () => {
  only(null);
  for (const [, call] of calls) await assert.rejects(call(), /permission required/);
  for (const [key, call] of calls) {
    only(key);
    // Past authorization the call may still fail on its empty input, but never on permission.
    await call().catch((error: Error) => assert.doesNotMatch(error.message, /permission required|not available/));
  }
  only("communications:delivery_retry");
  await assert.rejects(api.retry(req), /no approved policy/);
  only("communications:templates_publish");
  await assert.rejects(api.publish(req, "config.sync_stale", "sms", { version: 2 }), /not activated/);
  setAdminAuthority(null);
});

test("admin: the canonical verifier refuses without its settings and without tokens", async () => {
  const names = ["ADMIN_OIDC_ISSUER", "ADMIN_PANEL_CLIENT_ID", "ADMIN_SIGNING_KEYS_FILE", "NOTIFICATION_COMMAND_AUDIENCE", "NOTIFICATION_COMMAND_CLIENT_ID"];
  setAdminAuthority(commandAuthority);
  try {
    for (const name of names) delete process.env[name];
    for (const [, call] of calls) await assert.rejects(call(), /not configured/);
    Object.assign(process.env, {
      ADMIN_OIDC_ISSUER: "https://idp.example.test/realms/admin", ADMIN_PANEL_CLIENT_ID: "panel",
      ADMIN_SIGNING_KEYS_FILE: "/nonexistent", NOTIFICATION_COMMAND_AUDIENCE: "audience", NOTIFICATION_COMMAND_CLIENT_ID: "command",
    });
    // Forged identity and permission headers are not tokens.
    for (const [, call] of calls) await assert.rejects(call(), /command token is required/);
  } finally {
    for (const name of names) delete process.env[name];
    setAdminAuthority(null);
  }
});
