import { strict as assert } from "assert";
import { BadRequestException } from "@nestjs/common";
import {
  assertSecurePasswordChannel,
  isSecurePasswordChannel,
} from "./secure-password-channel";

process.env.EDGE_CHANNEL_SECRET = "edge-credential-test";

assert.equal(isSecurePasswordChannel("1"), true);
assert.equal(isSecurePasswordChannel(["1"]), true);
assert.equal(isSecurePasswordChannel(undefined), false);
assert.equal(isSecurePasswordChannel(""), false);
assert.equal(isSecurePasswordChannel("true"), false);
assert.equal(isSecurePasswordChannel(["1", "0"]), false);

assert.doesNotThrow(() => assertSecurePasswordChannel("1", "edge-credential-test"));

assert.throws(
  () => assertSecurePasswordChannel("1", "someone-else-value"),
  (error: unknown) => {
    assert.ok(error instanceof BadRequestException);
    return true;
  },
);

assert.throws(
  () => assertSecurePasswordChannel(undefined, "edge-credential-test"),
  (error: unknown) => {
    assert.ok(error instanceof BadRequestException);
    const body = error.getResponse() as { code?: string };
    assert.equal(body.code, "SECURE_CHANNEL_REQUIRED");
    return true;
  },
);

console.log("secure-password-channel.test.ts ok");
