import { ForbiddenException } from "@nestjs/common";

type Environment = Record<string, string | undefined>;
const MAILBOX = /^[a-z0-9._-]+(\+[a-z0-9._-]+)?@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Whether only test mailboxes register here. There is no switch for it. A built service that does not know its environment counts as Stage. */
export function registrationLimited(env: Environment = process.env): boolean {
  const name = env.HAMSU_APP_ENV ?? (env.NODE_ENV === "production" ? "" : "development");
  return name !== "production" && name !== "development" && name !== "test";
}

/** The entries of the list that are addresses. A list without one is as good as none. */
export const testMailboxes = (env: Environment = process.env): string[] =>
  (env.REGISTRATION_TEST_MAILBOXES ?? "").toLowerCase().split(",").map((entry) => entry.trim()).filter((entry) => MAILBOX.test(entry));

/**
 * Whether this address may register here (D-362 item 3: no real personal data on Test/Stage). On Stage only the test
 * mailboxes that the deployment names may, each also with a `+tag`; without a list nobody may.
 */
export function mayRegister(email: string, env: Environment = process.env): boolean {
  if (!registrationLimited(env)) return true;
  const address = email.trim().toLowerCase();
  if (!MAILBOX.test(address)) return false;
  const untagged = address.replace(/\+[^@]*@/, "@");
  return testMailboxes(env).some((entry) => entry === address || entry === untagged);
}

/** Asked before anything about the person is looked up, stored or sent, and again before the account is created. */
export function requireMayRegister(email: string): void {
  if (mayRegister(email)) return;
  throw new ForbiddenException({
    code: "REGISTRATION_TEST_ONLY", message: "This is a test environment. Only the mailboxes of the test can register here.",
  });
}
