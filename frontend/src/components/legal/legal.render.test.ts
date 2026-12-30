import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePage } from "@/components/home/HomePage";
import { acceptedVersions, NO_LEGAL_DOCUMENTS, publishedDocuments, type LegalDocument } from "@/lib/legal/documents";
import { NotFoundNotice } from "@/components/shell/NotFoundNotice";
import { LegalLinks } from "./LegalLinks";
import { LegalText } from "./LegalText";

const section = (title: string) => ({ title, paragraphs: [`${title} text`] });
const sample: LegalDocument = {
  version: "sample-1", validFrom: "2026-12-21",
  sections: { fa: ["a", "b", "c", "d"].map(section), en: ["one", "two"].map(section) },
};

test("while one of the two texts is missing, neither is linked nor named in an acceptance", () => {
  for (const documents of [NO_LEGAL_DOCUMENTS, { privacy: sample, terms: null }, { privacy: null, terms: sample }]) {
    assert.deepEqual(publishedDocuments(documents), []);
    assert.deepEqual(acceptedVersions(documents), {});
    assert.equal(renderToStaticMarkup(createElement(LegalLinks, { documents })), "");
  }
  const both = { privacy: { ...sample, version: "2" }, terms: sample };
  assert.deepEqual(publishedDocuments(both), ["terms", "privacy"]);
  assert.deepEqual(acceptedVersions(both), { termsVersion: "sample-1", privacyVersion: "2" });
});

test("the home page links to no text before the server has given both", () => {
  assert.doesNotMatch(renderToStaticMarkup(createElement(HomePage)), /href="\/(privacy|terms)"/);
});

test("an address without a page has one heading and a way back", () => {
  const html = renderToStaticMarkup(createElement(NotFoundNotice));
  assert.equal(html.match(/<h1/g)?.length, 1);
  assert.ok(html.includes('href="/"'));
});

test("links beside a form open in a new tab", () => {
  const html = renderToStaticMarkup(createElement(LegalLinks, { documents: { privacy: sample, terms: sample } }));
  assert.equal(html.match(/target="_blank"/g)?.length, 2);
  assert.ok(html.includes('href="/terms"') && html.includes('href="/privacy"'));
});

test("the page shows its version, first day and sections, and a list of them when there are many", () => {
  const page = (locale: "fa" | "en") => renderToStaticMarkup(createElement(LegalText, { kind: "privacy", document: sample, locale }));
  const fa = page("fa");
  assert.equal(fa.match(/<h1/g)?.length, 1);
  assert.equal(fa.match(/<h2/g)?.length, 4);
  assert.equal(fa.match(/href="#section-/g)?.length, 4);
  assert.ok(fa.includes("sample-1") && fa.includes("۳۰ آذر ۱۴۰۵"));
  assert.ok(!page("en").includes("#section-") && page("en").includes("21 December 2026"));
});
