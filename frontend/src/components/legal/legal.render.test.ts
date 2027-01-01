import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePage } from "@/components/home/HomePage";
import { acceptedVersions, NO_LEGAL_DOCUMENTS, publishedDocuments, type LegalDocument } from "@/lib/legal/documents";
import { NotFoundNotice } from "@/components/shell/NotFoundNotice";
import { LegalLinks } from "./LegalLinks";
import { LegalText } from "./LegalText";
import { TestTexts } from "./TestTexts";
import { AuthIntegrationError, fetchLegalAcceptance, fetchOwnTestText, readTestTexts } from "@/lib/auth/api";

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

test("test texts carry their mark, have their words on the page and link to no public page", () => {
  const html = renderToStaticMarkup(createElement(TestTexts, { documents: { privacy: sample, terms: sample }, locale: "en" }));
  assert.equal(html.match(/<details/g)?.length, 2);
  assert.ok((html.match(/common:legal\.test|legal\.test/g)?.length ?? 0) >= 2);
  assert.ok(html.includes("one text") && !html.includes("href="));
});

test("a test text is asked for with the address in the body, and an unclear answer counts as unread", async () => {
  const original = globalThis.fetch;
  const asked: { url: string; body: unknown }[] = [];
  const answering = (body: unknown, status = 200) => {
    globalThis.fetch = async (url, init) => {
      asked.push({ url: String(url), body: init?.body });
      return new Response(JSON.stringify(body), { status });
    };
  };
  const unread = (error: unknown) => error instanceof AuthIntegrationError && error.code === "AUTH_SERVICE_UNAVAILABLE";
  try {
    answering({ test: true, terms: sample, privacy: sample });
    assert.deepEqual(await readTestTexts("synthetic@example.test"), { terms: sample, privacy: sample });
    assert.ok(!asked[0].url.includes("synthetic") && asked[0].body === JSON.stringify({ email: "synthetic@example.test" }));
    for (const body of [{ terms: sample, privacy: sample }, { test: true, terms: sample }, {}]) {
      answering(body);
      await assert.rejects(readTestTexts("synthetic@example.test"), unread);
    }
    answering({ code: "REGISTRATION_TEST_ONLY" }, 403);
    await assert.rejects(readTestTexts("synthetic@example.test"), (error: unknown) => error instanceof AuthIntegrationError && error.code === "REGISTRATION_TEST_ONLY");

    answering({ due: [{ kind: "terms", version: "1", test: true }], accepted: [] });
    assert.equal((await fetchLegalAcceptance()).due[0].test, true);
    answering({ due: [{ kind: "terms", version: "1" }], accepted: [] });
    await assert.rejects(fetchLegalAcceptance(), unread);
    answering({ kind: "terms", version: sample });
    assert.equal(await fetchOwnTestText("terms", "1"), null);
  } finally {
    globalThis.fetch = original;
  }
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
