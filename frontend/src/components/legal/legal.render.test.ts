import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePage } from "@/components/home/HomePage";
import { acceptedVersions, LEGAL_DOCUMENTS, publishedDocuments, type LegalDocument } from "@/lib/legal/documents";
import { LegalLinks } from "./LegalLinks";
import { LegalText } from "./LegalText";

const section = (title: string) => ({ title, paragraphs: [`${title} text`] });
const sample: LegalDocument = {
  version: "sample-1", validFrom: "2026-12-21",
  sections: { fa: ["a", "b", "c", "d"].map(section), en: ["one", "two"].map(section) },
};

test("a text that is not published is neither linked nor named in an acceptance", () => {
  const none = { privacy: null, terms: null };
  assert.deepEqual(publishedDocuments(none), []);
  assert.deepEqual(acceptedVersions(none), {});
  assert.equal(renderToStaticMarkup(createElement(LegalLinks, { documents: none })), "");
  assert.deepEqual(acceptedVersions({ privacy: sample, terms: null }), { privacyVersion: "sample-1" });
});

test("every published text is complete in both languages and linked from the home page", () => {
  const home = renderToStaticMarkup(createElement(HomePage));
  for (const kind of ["privacy", "terms"] as const) {
    const document = LEGAL_DOCUMENTS[kind];
    assert.equal(home.includes(`href="/${kind}"`), document !== null, kind);
    if (!document) continue;
    assert.match(document.validFrom, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(document.version.length > 0 && document.version.length <= 64);
    assert.ok(document.sections.fa.length > 0);
    assert.equal(document.sections.fa.length, document.sections.en.length, `${kind}: both languages`);
  }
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
