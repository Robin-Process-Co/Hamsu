import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePage } from "./HomePage";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const html = renderToStaticMarkup(createElement(HomePage));
const footer = /<p class="footerMeta">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";

const SENTENCES = {
  en: "Photos: top of page by Larry D. Moore (CC BY 4.0); About section by Makubex1985 (CC BY-SA 4.0). Both via Wikimedia Commons, resized.",
  fa: "عکس\u200cها: بالای صفحه از Larry D. Moore (CC BY 4.0)؛ بخش «درباره همسو» از Makubex1985 (CC BY-SA 4.0). هر دو از Wikimedia Commons، با تغییر اندازه.",
};

for (const [locale, sentence] of Object.entries(SENTENCES)) {
  test(`the footer credits both photographs (${locale})`, () => {
    const texts = JSON.parse(readFileSync(join(root, `public/locales/${locale}/home.json`), "utf8")) as Record<string, string>;
    const shown = footer.replace(/<[^>]+>/g, "").replace(/home:(\w+)/g, (_match, key: string) => texts[key] ?? `missing ${key}`);
    assert.equal(shown, sentence);
  });
}

test("author and licence are links, isolated from the Persian text", () => {
  const links = [...footer.matchAll(/<a href="(https:[^"]+)"><bdi dir="ltr">([^<]+)<\/bdi><\/a>/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(links, [
    ["Larry D. Moore", "https://commons.wikimedia.org/wiki/File:Valero_Three_Rivers_Refinery_Texas_2020.jpg"],
    ["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"],
    ["Makubex1985", "https://commons.wikimedia.org/wiki/File:Petron_bataan_refinery_2.jpg"],
    ["CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/"],
  ]);
});

test("the page uses no photograph without a credit", () => {
  const used = new Set([...html.matchAll(/\/marketing\/([a-z-]+)-\d+\.jpg/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), ["hero-refinery", "support-petrochemical"]);
});
