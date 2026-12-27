// Synthetic sign-in flow through the public origin (synthetic-signin-e2e.sh). Prints check results only:
// never passwords, OTP codes, cookies or tokens.
import fs from "fs";
const ORIGIN = process.env.ORIGIN;
if (!ORIGIN) throw new Error("ORIGIN is not set");
const spec = JSON.parse(fs.readFileSync("/w/acct.json", "utf8"));
const jar = new Map();
const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
function keep(res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const [kv] = c.split(";"); const i = kv.indexOf("="); const k = kv.slice(0, i).trim(); const v = kv.slice(i + 1);
    if (/max-age=0|expires=thu, 01 jan 1970/i.test(c) || v === "") jar.delete(k); else jar.set(k, v);
  }
}
async function go(url, opts = {}) {
  let res, hops = 0;
  for (;;) {
    res = await fetch(url, { ...opts, redirect: "manual", headers: { ...(opts.headers || {}), cookie: ck() } });
    keep(res);
    if (res.status >= 300 && res.status < 400 && res.headers.get("location") && hops++ < 12) {
      url = new URL(res.headers.get("location"), url).toString(); opts = {}; continue;
    }
    return { res, url, body: await res.text() };
  }
}
const action = (html) => (html.match(/<form[^>]*action="([^"]+)"/) || [])[1]?.replace(/&amp;/g, "&");
const form = (o) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); if (!ok) fail++; };
async function code(prev) {
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try { const c = fs.readFileSync("/w/code.txt", "utf8").trim(); if (c && c !== prev) return c; } catch {}
  }
  return null;
}
async function signIn(round, prevCode) {
  let r = await go(`${ORIGIN}/api/v1/auth/oidc/start?ui_locales=en`);
  check(`${round}: login page served on public origin`, r.res.status === 200 && /name="password"/.test(r.body) && r.url.startsWith(ORIGIN + "/realms/hamsu-main/"));
  r = await go(action(r.body), form({ username: spec.email, password: spec.password, login: "" }));
  check(`${round}: password accepted, OTP sent (Keycloak -> identity with new secret)`, r.res.status === 200 && /id="otp"/.test(r.body) && !/otpUnavailable|unavailable/i.test(r.body.match(/<p class="[^"]*"[^>]*>[^<]*/g)?.join("") || ""));
  if (round === "login1") {
    const bad = await go(action(r.body), form({ otp: "000000" }));
    check(`${round}: wrong OTP rejected as invalid (verify channel authorized)`, bad.res.status === 200 && /class="otp invalid"/.test(bad.body));
    r = bad;
  }
  const c = await code(prevCode);
  check(`${round}: OTP email captured by sink`, !!c);
  if (!c) return null;
  r = await go(action(r.body), form({ otp: c }));
  check(`${round}: OTP accepted, PKCE callback completed`, r.url.startsWith(ORIGIN) && !r.url.includes("/realms/") , `final=${new URL(r.url).pathname}`);
  const s = await go(`${ORIGIN}/api/v1/auth/session`);
  check(`${round}: session active`, s.res.status === 200);
  return { code: c, csrf: s.res.status === 200 ? JSON.parse(s.body).csrfToken : "" };
}
async function logout(round, csrf) {
  const r = await go(`${ORIGIN}/api/v1/auth/logout`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hamsu-CSRF": csrf, Accept: "application/json", Origin: ORIGIN, Referer: ORIGIN + "/en/dashboard" }, body: "{}" });
  check(`${round}: logout accepted`, r.res.ok, `status=${r.res.status}`);
  const s = await go(`${ORIGIN}/api/v1/auth/session`);
  check(`${round}: session revoked`, s.res.status === 401);
}
const a = await signIn("login1", null);
if (a) await logout("login1", a.csrf);
jar.clear();
await sleep(62000); // OTP issuance cooldown is 60 s (otp-challenge.service).
const b = await signIn("relogin", a?.code);
if (b) await logout("relogin", b.csrf);
console.log(`RESULT fail=${fail}`);
process.exit(fail ? 1 : 0);
