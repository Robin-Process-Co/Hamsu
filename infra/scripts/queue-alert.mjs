/**
 * Mails one operator when a dead-letter queue holds a message, when the broker, notification-service
 * or its delivery stops, and when that has ended (D-208: any dead-lettered message is an alert).
 * Runs beside the services with the image of notification-service, whose mail settings and TLS rules it
 * uses, but not through that service, so it can report it too. It reads; it changes no queue.
 *
 *   node queue-alert.mjs           one look every five minutes
 *   node queue-alert.mjs --check   one look, no mail, no state: 0 when broker and service can be read
 *
 * A message in a dead-letter queue is mailed at once. Anything else has to last three looks, because a
 * release restarts the services. A mail a day says that this process runs: nothing here can report
 * the loss of this host or of the mail service, so the operator has to treat a missing one as an alert.
 * Mails and the log hold queue names, states and counts only; the log never holds the recipient.
 *
 * OPS_ALERT_EMAIL   the recipient; empty: nothing is mailed and nothing counts as reported
 * ALERT_STATE_FILE  what was reported, kept over restarts
 * ALERT_MAIL_MODULE the compiled mail sender of notification-service, relative to this file
 * MONITOR_SERVICE_URL, MONITOR_BROKER_URL, MONITOR_BROKER_USER, MONITOR_BROKER_PASSWORD
 */
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { probe, unjudged } from "./notification-monitor.mjs";

const EVERY_MS = 5 * 60_000;
const LOOKS = 3;
/** 09:00 in Iran. */
const DAILY_UTC_MINUTE = 5 * 60 + 30;
const MAX_WAIT_MS = 3_600_000;

const isDead = (failure) => failure === "dead_letters" || failure.startsWith("dead_letters:");
const queueOf = (failure) => failure.split(":")[1] ?? "notification.config-sync.dlq";
const countOf = (failure, counts) => (failure === "dead_letters" ? counts.deadLettered : counts[queueOf(failure)]) ?? 0;

const WORDS = {
  broker_unreachable: "The message broker cannot be read.",
  service_unreachable: "notification-service cannot be read.",
  consumer_disconnected: "notification-service is not connected to the broker.",
  market_consumer_disconnected: "The marketplace consumer of notification-service is not connected.",
  delivery_worker_stalled: "The delivery of notifications does not run.",
  delivery_backlog: "Notifications wait too long for their delivery.",
  queue_backlog: "Too many messages wait in notification.config-sync.",
  consumer_absent: "Nothing reads the queue notification.config-sync.",
};
const words = (failure, count) => {
  if (isDead(failure)) return `Dead-letter queue ${queueOf(failure)}: ${count} message(s).`;
  if (failure.startsWith("queue_absent:")) return `The queue ${queueOf(failure)} does not exist.`;
  if (failure.startsWith("consumer_absent:")) return `Nothing reads the queue ${queueOf(failure)}.`;
  return WORDS[failure] ?? failure;
};

/** The day whose daily mail is due at this time, as YYYY-MM-DD. */
const dayOf = (now) => new Date(now - DAILY_UTC_MINUTE * 60_000).toISOString().slice(0, 10);

/**
 * What to mail after a look, and the state to keep once that mail was accepted (`sent`) or not (`kept`).
 * `open`: per failure the looks in a row, whether it was reported, the count reported, and `due` when a mail
 * about it was not accepted: it is then reported even if it ends first.
 */
export function decide(state, { failures, counts }, now) {
  const before = state.open ?? {};
  const open = {};
  // What this look could not judge stays as it was: it is neither confirmed nor over.
  for (const failure of unjudged(Object.keys(before), failures)) open[failure] = before[failure];
  for (const failure of failures) {
    const known = before[failure] ?? { looks: 0, reported: false, count: 0 };
    open[failure] = { ...known, looks: known.looks + 1 };
  }
  const began = failures.filter((f) => (open[f].reported
    ? isDead(f) && countOf(f, counts) > open[f].count
    : isDead(f) || open[f].looks >= LOOKS));
  const ended = Object.keys(before).filter((f) => (before[f].reported || before[f].due) && !open[f]);
  const daily = state.day !== dayOf(now);

  // An unaccepted mail: what it would have said is still to be said.
  const kept = { ...state, open: structuredClone(open) };
  for (const f of began) kept.open[f].due = true;
  // Count 0: a message that comes before the end was reported is a new one.
  for (const f of ended) kept.open[f] = { ...before[f], count: 0 };
  const reported = structuredClone(open);
  for (const f of began) Object.assign(reported[f], { reported: true, due: false, count: isDead(f) ? countOf(f, counts) : 0 });
  // Messages that were taken out lower the mark, so that the next one is mailed again.
  for (const f of failures) if (isDead(f) && reported[f].reported) reported[f].count = countOf(f, counts);
  const sent = { day: daily ? dayOf(now) : state.day, open: reported };
  if (!began.length && !ended.length && !daily) return { mail: null, sent, kept: sent };

  const still = Object.keys(reported).filter((f) => reported[f].reported && !began.includes(f));
  const seen = Object.keys(reported).filter((f) => !reported[f].reported);
  const line = (f) => `- ${words(f, isDead(f) ? countOf(f, counts) || reported[f]?.count : 0)}`;
  const part = (title, list, text = line) => (list.length ? [title, ...list.map(text), ""] : []);
  const subject = began.length ? "Hamsu Stage: action needed"
    : ended.length ? "Hamsu Stage: a problem has ended"
      : still.length || seen.length ? "Hamsu Stage: daily check, problems are open" : "Hamsu Stage: daily check, all in order";
  const text = [
    ...part("New:", began),
    ...part("Ended:", ended, (f) => `- ${isDead(f) ? `Dead-letter queue ${queueOf(f)} is empty again.` : words(f)}`),
    ...part("Still open:", still),
    ...part("Seen just now, perhaps short:", seen),
    ...(began.length || still.length || seen.length ? [] : ["No problem is open.", ""]),
    `Checked at ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "This check runs every five minutes and writes at least once a day. If no mail comes for a day, the server, the check or the mail service does not work.",
  ].join("\n");
  return { mail: { subject, text }, sent, kept };
}

/** After mails that were not accepted: twice as long each time, so that a fault cannot fill a mailbox. */
export const waitAfter = (tries) => Math.min(EVERY_MS * 2 ** (tries - 1), MAX_WAIT_MS);

/** One look. `send` gets { to, subject, text, messageKey } and answers { outcome, errorCode }. */
export async function look({ state, result, to, send, now = Date.now(), log = console.log }) {
  const { mail, sent, kept } = decide(state, result, now);
  const names = result.failures.join(",") || "none";
  if (!mail) return sent;
  if (!to) {
    log(`alert: findings=${names} mail=no_recipient`);
    return kept;
  }
  if (now < (state.notBefore ?? 0)) return kept;
  const answer = await send({ to, ...mail, messageKey: randomUUID() }).catch(() => ({ outcome: "unknown", errorCode: "FAILED" }));
  log(`alert: findings=${names} mail=${answer.outcome}${answer.errorCode ? ` code=${answer.errorCode}` : ""}`);
  if (answer.outcome === "accepted") return sent;
  const tries = (state.tries ?? 0) + 1;
  return { ...kept, tries, notBefore: now + waitAfter(tries) };
}

const readState = (file) => {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    const whole = (e) => typeof e?.looks === "number" && typeof e.reported === "boolean" && typeof e.count === "number";
    return state.open && Object.values(state.open).every(whole) ? state : {};
  } catch {
    return {}; // The first look, or a damaged file: everything open is reported again.
  }
};

async function main() {
  const env = process.env;
  const ask = () => probe({
    serviceUrl: env.MONITOR_SERVICE_URL,
    brokerUrl: env.MONITOR_BROKER_URL,
    brokerAuth: `Basic ${Buffer.from(`${env.MONITOR_BROKER_USER}:${env.MONITOR_BROKER_PASSWORD}`).toString("base64")}`,
  });
  const to = (env.OPS_ALERT_EMAIL ?? "").trim();
  if (process.argv[2] === "--check") {
    let failures;
    for (let i = 0; i < 6; i += 1) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 5000));
      ({ failures } = await ask());
      if (!failures.includes("broker_unreachable") && !failures.includes("service_unreachable")) break;
    }
    const readable = (name) => (failures.includes(name) ? "no" : "yes");
    // Loaded and configured, not tried: only a mail that arrives proves the way.
    const { smtpSettings } = createRequire(import.meta.url)(env.ALERT_MAIL_MODULE);
    const mail = smtpSettings().host ? "configured" : "not_configured";
    console.log(`alert: broker=${readable("broker_unreachable")} service=${readable("service_unreachable")} mail=${mail} recipient=${to ? "set" : "none"}`);
    process.exitCode = readable("broker_unreachable") === "yes" && readable("service_unreachable") === "yes" ? 0 : 1;
    return;
  }
  const { smtpEmail } = createRequire(import.meta.url)(env.ALERT_MAIL_MODULE);
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
  let state = readState(env.ALERT_STATE_FILE);
  for (;;) {
    try {
      state = await look({ state, result: await ask(), to, send: (message) => smtpEmail.send(message) });
      // Replaced in one step: a cut write leaves the older state.
      writeFileSync(`${env.ALERT_STATE_FILE}.next`, JSON.stringify(state));
      renameSync(`${env.ALERT_STATE_FILE}.next`, env.ALERT_STATE_FILE);
    } catch {
      // A fixed text: an error's own message can carry a path or an address.
      console.error("alert: this look failed");
    }
    await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
