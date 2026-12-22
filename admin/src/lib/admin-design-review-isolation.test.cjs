// The Admin design review (design-review/) must never reach production code or routes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
function files(dir) {
  return fs.readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return fs.statSync(p).isDirectory() ? files(p) : [p];
  });
}

for (const file of files(path.join(root, "src"))) {
  if (!/\.(ts|tsx|cjs|mjs|css)$/.test(file) || file.endsWith("admin-design-review-isolation.test.cjs")) continue;
  assert.equal(/design-review|synthetic-api/.test(fs.readFileSync(file, "utf8")), false, file);
}
const pages = files(path.join(root, "src/pages")).map((f) => path.relative(path.join(root, "src/pages"), f));
assert.equal(pages.some((p) => /review|preview|synthetic|__visual__/i.test(p)), false);
const build = fs.readFileSync(path.join(root, "design-review/build.sh"), "utf8");
assert.match(build, /rm -rf "\$work\/src\/pages\/api"/);
assert.match(build, /-H 127\.0\.0\.1/);
const api = fs.readFileSync(path.join(root, "design-review/synthetic-api.ts"), "utf8");
for (const banned of ["fetch(", "process.env", "requireSession", "VAULT", "Bearer"]) {
  assert.equal(api.includes(banned), false, banned);
}
// The review-only entry route may set only the fixed synthetic placeholder cookie.
assert.match(api, /hamsu_admin_session=synthetic-review; Path=\/; HttpOnly; SameSite=Strict/);
assert.equal((api.match(/Set-Cookie/g) || []).length, 1);
console.log("admin-design-review-isolation.test.cjs ok");
