import { query } from "../db";
import { isTestAccount } from "../participation/synthetic-account";
import { mayRegister, registrationLimited } from "../registration-limit";

/**
 * A test account holds an invented number, which may be a stranger's: no access code goes to it by SMS (D-362).
 * A test account is one that was ever listed and, on Test/Stage, one whose mailbox is a test mailbox.
 */
export async function noSmsForTestAccount(userAccountId: string): Promise<boolean> {
  if (await isTestAccount(userAccountId)) return true;
  if (!registrationLimited()) return false;
  // Without the list of test mailboxes nobody can be told apart, so nobody gets one.
  if (!(process.env.REGISTRATION_TEST_MAILBOXES ?? "").trim()) return true;
  const { rows } = await query<{ email: string }>("SELECT email FROM user_account WHERE user_account_id = $1", [userAccountId]);
  return !rows[0] || mayRegister(rows[0].email);
}

/**
 * A test account gets e-mail only at a listed test mailbox, and those exist on Test/Stage alone. The doubt
 * that stops an SMS above counts as a test account here too.
 */
export async function emailForAccount(userAccountId: string, address: string | null): Promise<{ emailAllowed: boolean; testAccount: boolean }> {
  const testAccount = await noSmsForTestAccount(userAccountId);
  return { testAccount, emailAllowed: !testAccount || (registrationLimited() && address !== null && mayRegister(address)) };
}
