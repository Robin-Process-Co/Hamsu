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

const {
  parsePartiesPage,
  rejectSensitiveSearch,
  isUuid,
  applicableUserCaseKind,
  PartiesValidationError,
} = require("./parties-query.ts");

assert.deepEqual(parsePartiesPage({}), { limit: 25, offset: 0 });
assert.deepEqual(parsePartiesPage({ limit: "50", offset: "25" }), { limit: 50, offset: 25 });
assert.deepEqual(parsePartiesPage({ limit: "100", offset: "0" }), { limit: 100, offset: 0 });

for (const bad of [{ limit: "10" }, { limit: "0" }, { limit: "101" }, { offset: "-1" }, { offset: "1.5" }]) {
  assert.throws(() => parsePartiesPage(bad), PartiesValidationError);
}

assert.equal(isUuid("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), true);
assert.equal(isUuid("not-a-uuid"), false);

assert.throws(() => rejectSensitiveSearch({ nationalId: "0012345678" }), PartiesValidationError);
assert.throws(() => rejectSensitiveSearch({ passportNumber: "X1234567" }), PartiesValidationError);
assert.throws(() => rejectSensitiveSearch({ mobile: "+989121234567" }), PartiesValidationError);
rejectSensitiveSearch({ q: "ali" });

assert.equal(applicableUserCaseKind("iranian_individual"), "iranian_individual_kyc");
assert.equal(applicableUserCaseKind("non_iranian_individual"), "non_iranian_identity");
assert.equal(applicableUserCaseKind("legal_entity_operator"), "ceo_kyc");

console.log("parties-query-policy.test.cjs: ok");
