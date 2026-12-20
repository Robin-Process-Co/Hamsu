const assert = require("assert");
const path = require("path");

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

const { maskEmail, maskLastFour, maskE164, displayName } = require("./parties-mask.ts");

assert.equal(maskEmail("alice@example.test"), "a***@example.test");
assert.equal(maskEmail("x@y.z"), "x***@y.z");
assert.equal(maskEmail("not-an-email"), "***");
assert.equal(maskEmail(""), "***");
assert.equal(maskEmail(null), "***");
assert.equal(maskEmail("@nodomain"), "***");

assert.equal(maskLastFour("1234567890"), "***7890");
assert.equal(maskLastFour("1234"), "***");
assert.equal(maskLastFour("12"), "***");
assert.equal(maskLastFour(""), null);
assert.equal(maskLastFour(null), null);
assert.equal(maskLastFour("AB"), "***");

assert.equal(maskE164("+989121234567"), "+989***67");
assert.equal(maskE164("12345"), "***");
assert.equal(maskE164(""), null);

assert.equal(displayName("Ali", "Reza"), "Ali Reza");
assert.equal(displayName("  ", null), null);
assert.equal(displayName(null, null), null);

console.log("parties-mask.test.cjs: ok");
