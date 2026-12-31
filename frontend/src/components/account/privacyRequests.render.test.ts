import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PrivacyRequest } from "@/lib/auth/api";
import { PrivacyRequestList, isOpenRequest } from "./PrivacyRequests";

const request = (over: Partial<PrivacyRequest>): PrivacyRequest => ({
  id: "00000000-0000-4000-8000-000000000f01", reference: "PR-SYNTHETIC1", type: "deletion", status: "received",
  createdAt: "2026-12-22T08:00:00.000Z", description: "Synthetic text", answer: null, answeredAt: null, ...over,
});

test("a request is open until it is answered or declined", () => {
  assert.deepEqual((["received", "in_review", "answered", "declined"] as const).map((status) => isOpenRequest(request({ status }))), [true, true, false, false]);
});

test("the list names the request and its state, and keeps the typed text closed", () => {
  const html = renderToStaticMarkup(createElement(PrivacyRequestList, { requests: [request({ status: "in_review" })], locale: "en" }));
  assert.match(html, /requests\.type\.deletion/);
  assert.match(html, /requests\.status\.in_review/);
  assert.match(html, /PR-SYNTHETIC1/);
  assert.match(html, /aria-expanded="false"/);
  assert.equal(html.includes("Synthetic text"), false);
});
