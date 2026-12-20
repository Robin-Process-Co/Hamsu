const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "../../..");
const doc = fs.readFileSync(path.join(root, "Docs", "admin-menu.md"), "utf8");
const start = doc.indexOf("## 4. Menu");
const end = doc.indexOf("## 5. Cross-cutting");
assert.ok(start >= 0 && end > start);
const section = doc.slice(start, end);
const ids = [...section.matchAll(/^#### (3\.\d+\.\d+) /gm)].map((match) => match[1]);
assert.ok(ids.length >= 70, `expected the section 4 catalog, found ${ids.length}`);

const inventoryPath = path.join(root, "admin", "review", "admin-menu-inventory.md");
const inventory = fs.readFileSync(inventoryPath, "utf8");
for (const id of ids) {
  assert.ok(inventory.includes(`| ${id} |`), `inventory missing ${id}`);
}
assert.ok(inventory.includes("این فایل فقط برای بازبینی مالک است"));
assert.ok(inventory.includes("/security/rbac"));
assert.ok(inventory.includes("/security/permissions"));

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(ts|tsx|css|json)$/.test(entry.name)) continue;
    const text = fs.readFileSync(full, "utf8");
    assert.equal(
      text.includes("admin-menu-inventory"),
      false,
      `${full} must not import the review inventory`,
    );
  }
}
walk(path.join(root, "admin", "src"));

console.log(`admin-menu-inventory.test.cjs: ok (${ids.length} catalog ids)`);
