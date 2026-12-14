import assert from "assert";
import {
  REGISTRATION_EMAIL_DELIVERY_RETENTION_DAYS,
  sanitizeSmtpFailure,
} from "./registration-email-delivery";

assert.equal(REGISTRATION_EMAIL_DELIVERY_RETENTION_DAYS, 180);

function smtpErr(partial: {
  message?: string;
  code?: string;
  responseCode?: number;
}): Error {
  const err = new Error(
    partial.message ?? "provider text must never be persisted password=leaked-secret token=abc",
  ) as Error & { code?: string; responseCode?: number };
  if (partial.code) err.code = partial.code;
  if (partial.responseCode != null) err.responseCode = partial.responseCode;
  return err;
}

const authFail = sanitizeSmtpFailure(
  smtpErr({
    code: "EAUTH",
    responseCode: 535,
    message: "Invalid login: 535 Authentication failed password=leaked-secret",
  }),
);
assert.equal(authFail.errorCode, "smtp_auth_failed");
assert.equal(authFail.errorDetail, "SMTP authentication failed");
assert.equal(authFail.errorDetail.includes("leaked-secret"), false);
assert.equal(authFail.errorDetail.includes("password"), false);

const connFail = sanitizeSmtpFailure(
  smtpErr({ code: "ECONNREFUSED", message: "connect ECONNREFUSED 127.0.0.1:25" }),
);
assert.equal(connFail.errorCode, "smtp_connection_failed");
assert.equal(connFail.errorDetail, "SMTP connection failed");

const rejected = sanitizeSmtpFailure(
  smtpErr({ responseCode: 550, message: "550 mailbox unavailable token=abc" }),
);
assert.equal(rejected.errorCode, "smtp_rejected");
assert.equal(JSON.stringify(rejected).includes("token=abc"), false);

const generic = sanitizeSmtpFailure(
  smtpErr({ message: "something odd with token=abc password=x" }),
);
assert.equal(generic.errorCode, "smtp_send_failed");
assert.equal(generic.errorDetail, "SMTP send failed");
assert.equal(JSON.stringify(generic).includes("token=abc"), false);
assert.equal(JSON.stringify(generic).includes("password=x"), false);

console.log("registration-email-delivery.test.ts: ok");
