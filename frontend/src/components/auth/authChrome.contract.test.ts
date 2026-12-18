import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const repoRoot = path.resolve(frontendRoot, "..");

function readFrontend(relativePath: string): string {
  return readFileSync(path.join(frontendRoot, relativePath), "utf8");
}

function readRepo(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
}

test("home controls align to the viewport and stay visible on the navy panel", () => {
  const nextCss = readFrontend("src/components/auth/AuthLayout.module.css");
  assert.match(nextCss, /\.topBar\s*\{[^}]*position:\s*absolute/s);
  assert.match(nextCss, /\.topBar\s*\{[^}]*inset-inline:\s*0/s);
  const nextDesktop = nextCss.slice(nextCss.indexOf("@media (min-width: 1024px)"));
  assert.match(nextDesktop, /\.homeLink\s*\{[^}]*color:\s*var\(--color-text-inverse\)/);

  const themeCss = readRepo("infra/keycloak/themes/hamsu/login/resources/css/login.css");
  assert.match(themeCss, /\.topbar\s*\{[^}]*position:\s*absolute/s);
  assert.match(themeCss, /\.topbar\s*\{[^}]*inset-inline:\s*0/s);
  const themeDesktop = themeCss.slice(themeCss.indexOf("@media (min-width: 1024px)"));
  assert.match(themeDesktop, /\.home\s*\{[^}]*color:\s*var\(--color-text-inverse\)/);

  const template = readRepo("infra/keycloak/themes/hamsu/login/template.ftl");
  const header = template.indexOf('<header class="topbar">');
  const main = template.indexOf('<div class="main">');
  assert.ok(header >= 0 && header < main);
});

test("otp and password styles keep the registration field metrics", () => {
  const fields = readFrontend("src/components/ui/Field.module.css");
  assert.match(fields, /\.controlWrap\s*\{[^}]*display:\s*flex/s);
  assert.match(fields, /\.controlWrap\s*\{[^}]*min-height:\s*var\(--touch-min\)/s);
  assert.match(fields, /\.controlWrap\s*\{[^}]*border-radius:\s*var\(--radius-control\)/s);
  assert.equal(/\.trailing\s*\{[^}]*position:\s*absolute/s.test(fields), false);
  assert.match(fields, /\.input\.otp\s*\{[^}]*text-align:\s*center/s);
  assert.match(fields, /\.input\.otp\s*\{[^}]*letter-spacing:\s*4px/s);
  assert.match(fields, /\.input::-ms-reveal/);

  const theme = readRepo("infra/keycloak/themes/hamsu/login/resources/css/login.css");
  assert.match(theme, /\.password\s*\{[^}]*display:\s*flex/s);
  const otp = readRepo("infra/keycloak/themes/hamsu/login/hamsu-otp.ftl");
  assert.match(otp, /type="text"/);
  assert.equal(otp.includes('type="number"'), false);
  assert.match(otp, /autocomplete="one-time-code"/);
  assert.match(otp, /padStart\(2, "0"\)/);
});
