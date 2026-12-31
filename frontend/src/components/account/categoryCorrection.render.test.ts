import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CategoryRequestCard, categoryProblems, type CategoryForm } from "./CategoryCorrection";

const empty: CategoryForm = { firstName: "", lastName: "", nationalId: "", mobile: "", nationality: "", reason: "", evidence: "" };

test("each target asks only for what it needs, and a request also for reason and evidence", () => {
  assert.deepEqual(Object.keys(categoryProblems("iranian_individual", "self", empty)), ["firstName", "lastName", "nationalId", "mobile"]);
  assert.deepEqual(Object.keys(categoryProblems("non_iranian_individual", "self", empty)), ["nationality"]);
  assert.deepEqual(Object.keys(categoryProblems("non_iranian_individual", "request", empty)), ["nationality", "reason", "evidence"]);
  assert.deepEqual(categoryProblems("non_iranian_individual", "self", { ...empty, nationality: "DE" }), {});
});

test("numbers that cannot be right are named before anything is sent", () => {
  const wrong = categoryProblems("iranian_individual", "self", { ...empty, firstName: "A", lastName: "B", nationalId: "0000000000", mobile: "12" });
  assert.deepEqual(wrong, { nationalId: "nationalIdWrong", mobile: "mobileWrong" });
});

test("a request shows its state and says when there is no answer yet", () => {
  const html = renderToStaticMarkup(createElement(CategoryRequestCard, { locale: "en", request: {
    id: "synthetic", reference: "CC-SYNTHETIC1", status: "in_review", currentCategory: "iranian_individual", targetCategory: "non_iranian_individual",
    createdAt: "2026-12-22T08:00:00.000Z", answer: null, answeredAt: null } }));
  assert.match(html, /CC-SYNTHETIC1/);
  assert.match(html, /category\.status\.in_review/);
  assert.match(html, /category\.noAnswer/);
});
