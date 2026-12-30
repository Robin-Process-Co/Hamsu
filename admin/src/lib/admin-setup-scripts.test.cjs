/**
 * The browser scripts for the first Admin sign-in run by hand on a host, so CI never notices when
 * they no longer find a field. Every label and button name they look for must be on the pages.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pages = ["login/index", "setup/password", "setup/totp"].map((page) => read(`admin/src/pages/${page}.tsx`)).join("\n");

for (const name of ["admin-setup-flow-e2e", "admin-setup-flow-browser-probe", "admin-setup-middleware-probe"]) {
  const script = read(`infra/scripts/${name}.mjs`);
  const labels = [...script.matchAll(/getByLabel\("([^"]+)"/g)].map((m) => m[1]);
  const buttons = [...script.matchAll(/getByRole\("button", \{ name: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(labels.length > 0 && buttons.length > 0, `${name}: no label or button found in the script`);
  for (const label of labels) assert.ok(pages.includes(`label="${label}"`), `${name}: no page has the field «${label}»`);
  for (const button of buttons) assert.ok(pages.includes(`"${button}"}`), `${name}: no page has the button «${button}»`);
}
// Every password, key and token field is the shared one, which has the show button and hides the text again.
const sources = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? sources(file) : file.endsWith(".tsx") ? [file] : [];
});
for (const file of sources(path.join(root, "admin/src"))) {
  if (file.endsWith(path.join("ui", "Field.tsx"))) continue;
  const text = fs.readFileSync(file, "utf8");
  assert.equal(/type=(?:"password"|\{[^}]*"password")/.test(text), false, `${file}: use SecretInput for a secret`);
  for (const [tag] of text.matchAll(/<(?:TextInput|input)\b(?:=>|[^>])*?autoComplete="(?:current|new)-password"/g)) assert.fail(`${file}: use SecretInput: ${tag}`);
}
console.log("admin-setup-scripts tests passed");
