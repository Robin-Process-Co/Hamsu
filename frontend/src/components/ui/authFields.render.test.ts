import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthLayout } from "../auth/AuthLayout";
import { OtpField } from "./OtpField";
import { PasswordField } from "./PasswordField";

test("password visibility control keeps its own slot beside the value", () => {
  const html = renderToStaticMarkup(
    createElement(PasswordField, {
      id: "pw",
      label: "Password",
      value: "012345Aa!",
      onChange: () => undefined,
    }),
  );
  const inputAt = html.indexOf("<input");
  const buttonAt = html.indexOf("<button");
  assert.ok(inputAt >= 0 && buttonAt > inputAt);
  assert.match(html, /<input[^>]*type="password"/);
  assert.match(html, /<button[^>]*type="button"/);
  assert.match(html, /class="controlWrap"/);
  assert.match(html, /class="trailing"/);
  assert.match(html, /value="012345Aa!"/);
  assert.equal(html.includes('onClick'), false);
});

test("otp field renders one text input and preserves leading zeros", () => {
  const html = renderToStaticMarkup(
    createElement(OtpField, {
      id: "otp",
      label: "Code",
      value: "012345",
      onChange: () => undefined,
      error: "Incorrect code",
    }),
  );
  assert.match(html, /<input[^>]*type="text"/);
  assert.equal(html.includes('type="number"'), false);
  assert.match(html, /inputMode="numeric"/);
  assert.match(html, /autoComplete="one-time-code"/);
  assert.match(html, /value="012345"/);
  assert.match(html, /class="input ltr otp invalid"/);
  assert.match(html, /aria-invalid="true"/);
});

test("authentication header is outside the form column", () => {
  const html = renderToStaticMarkup(
    createElement(AuthLayout, { title: "Sign in", children: "form" }),
  );
  const header = html.indexOf('class="topBar"');
  const brand = html.indexOf('class="brandPanel"');
  const main = html.indexOf('<main class="main"');
  assert.ok(header >= 0 && brand > header && main > brand);
  assert.match(html, /aria-label="common:backHome"/);
  assert.match(html, /<a href="\/"/);
});
