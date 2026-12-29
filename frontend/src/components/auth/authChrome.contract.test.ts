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

function ruleContains(css: string, selector: string, declaration: string): boolean {
  const pattern = new RegExp(`${selector}\\s*\\{[^}]*${declaration}`);
  return pattern.test(css);
}

test("home controls align to the viewport and stay visible on the navy panel", () => {
  const nextCss = readFrontend("src/components/auth/AuthLayout.module.css");
  assert.equal(ruleContains(nextCss, "\\.topBar", "position:\\s*absolute"), true);
  assert.equal(ruleContains(nextCss, "\\.topBar", "inset-inline:\\s*0"), true);
  const nextDesktop = nextCss.slice(nextCss.indexOf("@media (min-width: 1024px)"));
  assert.equal(ruleContains(nextDesktop, "\\.homeLink", "color:\\s*var\\(--color-text-inverse\\)"), true);

  const themeCss = readRepo("infra/keycloak/themes/hamsu/login/resources/css/login.css");
  assert.equal(ruleContains(themeCss, "\\.topbar", "position:\\s*absolute"), true);
  assert.equal(ruleContains(themeCss, "\\.topbar", "inset-inline:\\s*0"), true);
  const themeDesktop = themeCss.slice(themeCss.indexOf("@media (min-width: 1024px)"));
  assert.equal(ruleContains(themeDesktop, "\\.home", "color:\\s*var\\(--color-text-inverse\\)"), true);

  const template = readRepo("infra/keycloak/themes/hamsu/login/template.ftl");
  const header = template.indexOf('<header class="topbar">');
  const main = template.indexOf('<main class="main">');
  assert.ok(header >= 0 && header < main);
  assert.equal(template.split("</main>").length, 2);
});

test("otp and password styles keep the registration field metrics", () => {
  const fields = readFrontend("src/components/ui/Field.module.css");
  assert.equal(ruleContains(fields, "\\.controlWrap", "display:\\s*flex"), true);
  assert.equal(ruleContains(fields, "\\.controlWrap", "min-height:\\s*var\\(--touch-min\\)"), true);
  assert.equal(ruleContains(fields, "\\.controlWrap", "border-radius:\\s*var\\(--radius-control\\)"), true);
  assert.equal(ruleContains(fields, "\\.trailing", "position:\\s*absolute"), false);
  assert.equal(ruleContains(fields, "\\.input\\.otp", "text-align:\\s*center"), true);
  assert.equal(ruleContains(fields, "\\.input\\.otp", "letter-spacing:\\s*4px"), true);
  assert.match(fields, /\.input::-ms-reveal/);

  const theme = readRepo("infra/keycloak/themes/hamsu/login/resources/css/login.css");
  assert.equal(ruleContains(theme, "\\.password", "display:\\s*flex"), true);
  const otp = readRepo("infra/keycloak/themes/hamsu/login/hamsu-otp.ftl");
  assert.match(otp, /type="text"/);
  assert.equal(otp.includes('type="number"'), false);
  assert.match(otp, /autocomplete="one-time-code"/);
  assert.match(otp, /padStart\(2, "0"\)/);
  // D-134 hold: no "enter the code" lead, because no code was sent.
  assert.match(otp, /<#elseif state != "hold">\s*<#--[^>]*-->\s*<p class="subtitle">\$\{msg\("otpIntro"\)\}/);
});

function messageKeys(relativePath: string): Map<string, string> {
  const entries = readRepo(relativePath)
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as [string, string]);
  return new Map(entries);
}

test("Keycloak messages use the product password wording in both languages", () => {
  const fa = messageKeys("infra/keycloak/themes/hamsu/login/messages/messages_fa.properties");
  const en = messageKeys("infra/keycloak/themes/hamsu/login/messages/messages_en.properties");
  assert.deepEqual([...fa.keys()].sort(), [...en.keys()].sort());
  // Built-in password messages that the update-password page can show are overridden.
  for (const key of ["updatePasswordMessage", "notMatchPasswordMessage", "invalidPasswordMinLengthMessage", "invalidPasswordHistoryMessage"]) {
    assert.ok(fa.has(key), key);
  }
  for (const [key, text] of fa) {
    assert.doesNotMatch(text, /گذرواژه|کلمه\s*عبور/, key);
    // Persian placeholders keep the Keycloak argument markers.
    if (/\{0\}/.test(en.get(key) ?? "")) assert.match(text, /\{0\}/, key);
  }
});

test("Keycloak checkbox keeps the native input and uses the brand states", () => {
  const theme = readRepo("infra/keycloak/themes/hamsu/login/resources/css/login.css");
  assert.equal(ruleContains(theme, "\\.check input", "accent-color:\\s*var\\(--color-action-primary\\)"), true);
  assert.equal(ruleContains(theme, "\\.check input", "appearance:\\s*none"), false);
  assert.equal(ruleContains(theme, "\\.check", "min-height:\\s*var\\(--touch-min\\)"), true);
  assert.equal(ruleContains(theme, "\\.check input:focus-visible", "outline:\\s*2px solid"), true);
  assert.match(theme, /\.check:has\(input:disabled\)/);
  const update = readRepo("infra/keycloak/themes/hamsu/login/login-update-password.ftl");
  assert.match(update, /<input id="logout-sessions" name="logout-sessions" type="checkbox"/);
  assert.match(update, /autocomplete="new-password"/);
});
