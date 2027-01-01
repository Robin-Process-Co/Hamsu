/**
 * Every kind of event a service emits is taken by a queue of infra/rabbitmq/definitions.json.
 * A sender marks an event as sent only when a queue took it; one of a kind no queue is bound for
 * stays in its outbox and holds back every event behind it.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.join(__dirname, "..", "..", "..");
// Where the type is not written at the place of emission, the names it can take are listed here.
const INDIRECT = {
  "event.eventType": [],                       // the outbox itself: passes on what it was given
  "envelope?.event_type": [],                  // a consumer reporting a failed delivery, not an emission
  "alert.event": ["config.sync_stale", "config.sync_blocked", "config.sync_recovered"],
  "CONFIG_PUBLISHED": ["config.published"],
  "PARTY_RESTRICTION_CHANGED": ["identity.party_restriction_changed"],
  "UNDERTAKING_DUE": ["identity.undertaking_due"],
  // Handed over as a list; the consumer that turns them into notices declares its own queue as well.
  "[...IDENTITY_NOTICE_EVENTS]": [
    "identity.verification_status_changed", "identity.representative_replaced", "identity.passport_expiring", "identity.passport_expired",
    "identity.representative_change_received", "identity.recheck_received", "identity.service_disrupted",
  ],
  "[...SCANNER_ALERT_EVENTS]": ["identity.malware_scan_disrupted", "identity.malware_scan_recovered"],
  "PAYMENT_CONFIRMED": ["payment.confirmed"],
  "PAYMENT_CONFIRMATION_WITHDRAWN": ["payment.confirmation_withdrawn"],
  "envelope.event_type": [],                   // a sender reporting an event it could not route, not an emission
};
/**
 * Payment facts have no queue in definitions.json, on purpose. Their only queues are the inbox and the
 * parking queue of competition-service, declared by that consumer, and contract-service refuses to mark
 * one as sent unless a queue took it and its required queues exist. A catch-all binding here would make
 * every payment event "routed" while its consumer is not bound, and so switch that refusal off.
 */
// A confirmed disruption moves deadlines only in competition-service: until its consumer has bound the key, the
// broker returns the event and it stays in the outbox of notification-service, never in a queue nobody reads.
const BOUND_BY_CONSUMER = ["payment.confirmed", "payment.confirmation_withdrawn", "confirmation.disruption_validated"];

/** Services that take events. Their `eventType` names a notice or an alert route, not an emission. */
const CONSUMERS_ONLY = ["notification-service"];
/** What such a service does send, and the only files that send. */
const OWN_EVENTS = {
  "notification-service": {
    files: ["disruptions/disruptions.ts", "infra/outbox.ts", "workers.ts"],
    types: ["confirmation.disruption_validated"],
  },
};
const SENDS = /outbox|\.publish\(|sendToQueue/i;

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.ts$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name) ? [full] : [];
  });
}

/** Topic match of RabbitMQ: `*` is one word, `#` is any number of words. */
function matches(pattern, key) {
  const walk = (p, k) => {
    if (p.length === 0) return k.length === 0;
    if (p[0] === "#") return walk(p.slice(1), k) || (k.length > 0 && walk(p, k.slice(1)));
    return k.length > 0 && (p[0] === "*" || p[0] === k[0]) && walk(p.slice(1), k.slice(1));
  };
  return walk(pattern.split("."), key.split("."));
}

test("every emitted event type is bound to a queue", () => {
  const emitted = new Map();
  const unknown = [];
  const services = fs.readdirSync(path.join(ROOT, "services")).filter((name) => fs.existsSync(path.join(ROOT, "services", name, "src")));
  for (const service of services) {
    if (CONSUMERS_ONLY.includes(service)) {
      const root = path.join(ROOT, "services", service, "src");
      const sending = sources(root).filter((file) => SENDS.test(fs.readFileSync(file, "utf8")))
        .map((file) => path.relative(root, file).replace(/\\/g, "/")).sort();
      const own = OWN_EVENTS[service] ?? { files: [], types: [] };
      assert.deepEqual(sending, own.files, `${service} sends events from other files: list them in OWN_EVENTS`);
      for (const type of own.types) emitted.set(type, `services/${service}`);
      continue;
    }
    for (const file of sources(path.join(ROOT, "services", service, "src"))) {
      fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
        // A value handed to the outbox: `eventType: <expression>` or a positional `event.eventType`.
        const at = line.match(/\beventType\s*:\s*(.+)$/) || line.match(/^\s*(event\.eventType),\s*$/);
        if (!at) return;
        const value = at[1].trim();
        // A declaration of the field, not an emission.
        if (/^(string|EventType)\b/.test(value)) return;
        const where = `${path.relative(ROOT, file).replace(/\\/g, "/")}:${index + 1}`;
        const literals = [...value.matchAll(/["'`]([a-z_]+(?:\.[a-z_]+)+)["'`]/g)].map((m) => m[1]);
        const name = value.replace(/[,;}\s].*$/, "");
        const types = literals.length > 0 ? literals : INDIRECT[name];
        if (!types) unknown.push(`${where}: ${value}`);
        else for (const type of types) emitted.set(type, where);
      });
    }
  }
  for (const types of Object.values(INDIRECT)) for (const type of types) emitted.set(type, emitted.get(type) ?? "listed in this test");
  assert.deepEqual(unknown, [], "an event type this test cannot read: write it as a literal or list it in INDIRECT");
  const definitions = JSON.parse(fs.readFileSync(path.join(ROOT, "infra", "rabbitmq", "definitions.json"), "utf8"));
  const queues = new Set(definitions.queues.map((queue) => queue.name));
  const patterns = definitions.bindings
    .filter((binding) => binding.source === "hamsu.domain" && binding.destination_type === "queue" && queues.has(binding.destination))
    .map((binding) => binding.routing_key);
  const taken = (type) => patterns.some((pattern) => matches(pattern, type));
  const unbound = [...emitted].filter(([type]) => !BOUND_BY_CONSUMER.includes(type) && !taken(type)).map(([type, where]) => `${type} (${where})`);
  assert.deepEqual(unbound, [], "no queue of definitions.json takes these events");
  for (const type of BOUND_BY_CONSUMER) {
    assert.ok(emitted.has(type), `${type} was not found by the scan`);
    assert.equal(taken(type), false, `${type} must not be taken by a catch-all queue: its sender relies on being refused while its consumer is not bound`);
  }
  // The scan found the events: an empty result must not pass for a clean one.
  for (const type of ["offer.submitted", "offer.revised", "reserve.invited", "allocation.created", "fee.invoice_issued", "opportunity.published", "config.published"]) {
    assert.ok(emitted.has(type), `${type} was not found by the scan`);
  }
  assert.equal(matches("offer.#", "offer.submitted"), true);
  assert.equal(matches("offer.#", "offers.submitted"), false);
  assert.equal(matches("a.*", "a.b.c"), false);
});
