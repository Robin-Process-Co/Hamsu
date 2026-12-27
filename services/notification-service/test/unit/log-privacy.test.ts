import { strict as assert } from "assert";
import { describeUnexpectedError } from "@hamsu/shared";
import { test } from "../harness";

// Synthetic values only.
const RECIPIENT = "someone@example.invalid";
const PHONE = "+989121234567";

test("log privacy: an unexpected error is described without its message or fields", () => {
  const error = Object.assign(new Error(`550 rejected ${RECIPIENT}\n    at ${PHONE}`), {
    code: "EENVELOPE", rejected: [RECIPIENT], detail: `Key (phone)=(${PHONE}) already exists.`,
  });
  const logged = JSON.stringify(describeUnexpectedError(error));
  for (const value of [RECIPIENT, PHONE]) assert.equal(logged.includes(value), false);
  assert.match(logged, /EENVELOPE/);
});
