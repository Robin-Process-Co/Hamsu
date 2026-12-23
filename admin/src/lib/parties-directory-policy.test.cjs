const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "../..");
const files = [
  "src/lib/identity-read-db.ts",
  "src/lib/parties-directory.ts",
  "src/lib/parties-http.ts",
  "src/lib/parties-mask.ts",
  "src/lib/parties-query.ts",
  "src/pages/api/identity/parties/users.ts",
  "src/pages/api/identity/parties/users/[userAccountId].ts",
  "src/pages/api/identity/parties/organizations.ts",
  "src/pages/api/identity/parties/organizations/[organizationId].ts",
  "src/pages/identity/parties/index.tsx",
  "src/pages/identity/parties/users/[userAccountId].tsx",
  "src/pages/identity/parties/organizations/[organizationId].tsx",
];

const combined = files.map((rel) => fs.readFileSync(path.join(root, rel), "utf8")).join("\n");

assert.equal(combined.includes("SELECT *"), false);
assert.equal(combined.includes("password_hash"), false);
assert.equal(combined.includes("keycloak_subject"), false);
assert.equal(combined.includes("object_key"), false);
assert.equal(combined.includes("ceo_identity_info"), false);
assert.equal(combined.includes("company_registration_info"), false);
assert.equal(combined.includes("ceo_full_name"), false);
assert.equal(combined.includes("IDENTITY_DATABASE_URL"), false);
assert.equal(fs.readFileSync(path.join(root, "src/lib/identity-read-db.ts"), "utf8").includes("IDENTITY_DATABASE_READ_URL"), true);
assert.equal(combined.includes("company_info_evidence"), false);
assert.equal(combined.includes("/identity/config/providers"), false);

const apiDir = path.join(root, "src/pages/api/identity/parties");
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".ts")) {
      const text = fs.readFileSync(full, "utf8");
      assert.equal(text.includes("req.method !== \"GET\"" ) || text.includes("requirePartiesAccess"), true);
      assert.equal(/\b(POST|PUT|PATCH|DELETE)\b/.test(text) && text.includes("export default"), false);
    }
  }
}
walk(apiDir);

const usersApi = fs.readFileSync(path.join(root, "src/pages/api/identity/parties/users.ts"), "utf8");
assert.equal(usersApi.includes("IDENTITY_USERS_VIEW"), true);
assert.equal(usersApi.includes("IDENTITY_ORGANIZATIONS_VIEW"), false);

const orgsApi = fs.readFileSync(path.join(root, "src/pages/api/identity/parties/organizations.ts"), "utf8");
assert.equal(orgsApi.includes("IDENTITY_ORGANIZATIONS_VIEW"), true);
assert.equal(orgsApi.includes("IDENTITY_USERS_VIEW"), false);

const indexPage = fs.readFileSync(path.join(root, "src/pages/identity/parties/index.tsx"), "utf8");
assert.equal(indexPage.includes("nationalId"), false);
assert.equal(indexPage.includes("passport"), false);
assert.equal(indexPage.includes("mobile"), false);
assert.equal(indexPage.includes("D-138"), false);
assert.equal(indexPage.includes("خروجی"), false);

const userDetail = fs.readFileSync(
  path.join(root, "src/pages/identity/parties/users/[userAccountId].tsx"),
  "utf8",
);
// Operator screens name the pending policy in plain words, not by decision identifier (TASK 13B).
assert.equal(userDetail.includes("D-138"), false);
assert.equal(userDetail.includes("سیاست دسترسی برنامه اصلی هنوز فعال نشده است"), true);
assert.equal(userDetail.includes("صلاحیت مشارکت"), true);

console.log("parties-directory-policy.test.cjs: ok");
