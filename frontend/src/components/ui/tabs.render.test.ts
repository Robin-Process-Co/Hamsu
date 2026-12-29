import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { nextTabIndex, parseTabParam } from "../../lib/ui/tabs";
import { pageOfUrl } from "../../lib/ui/usePageTab";
import { TabPanel, Tabs } from "./Tabs";

test("arrow keys follow the visual order in RTL and LTR and wrap at both ends", () => {
  assert.equal(nextTabIndex("ArrowLeft", 0, 3, true), 1);
  assert.equal(nextTabIndex("ArrowRight", 0, 3, true), 2);
  assert.equal(nextTabIndex("ArrowRight", 2, 3, false), 0);
  assert.equal(nextTabIndex("ArrowLeft", 0, 3, false), 2);
  assert.equal(nextTabIndex("Home", 2, 3, true), 0);
  assert.equal(nextTabIndex("End", 0, 3, true), 2);
  assert.equal(nextTabIndex("Tab", 0, 3, true), null);
});

test("URL tab state accepts only known ids", () => {
  assert.equal(parseTabParam("b", ["a", "b"] as const, "a"), "b");
  assert.equal(parseTabParam("c", ["a", "b"] as const, "a"), "a");
  assert.equal(parseTabParam(["b"], ["a", "b"] as const, "a"), "a");
});

test("tabs and panels are wired with roving tabindex", () => {
  const html = renderToStaticMarkup(
    createElement("div", null, [
      createElement(Tabs, {
        key: "tabs",
        items: [
          { id: "one", label: "One" },
          { id: "two", label: "Two", invalidLabel: "has errors" },
        ],
        value: "one",
        onChange: () => undefined,
        label: "Sections",
        idBase: "demo",
      }),
      createElement(TabPanel, { key: "p1", idBase: "demo", id: "one", active: true, children: "first" }),
      createElement(TabPanel, { key: "p2", idBase: "demo", id: "two", active: false, children: "second" }),
    ]),
  );
  assert.match(html, /role="tablist" aria-label="Sections"/);
  assert.match(html, /id="demo-tab-one"[^>]*aria-selected="true"[^>]*aria-controls="demo-panel-one"[^>]*tabindex="0"/);
  assert.match(html, /id="demo-tab-two"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(html, /role="tabpanel" id="demo-panel-one" aria-labelledby="demo-tab-one"/);
  assert.match(html, /id="demo-panel-two"[^>]*hidden=""/);
  assert.ok(html.includes("has errors"));
});

test("a disabled tab is passed over by the keyboard, and says why it is closed", () => {
  const enabled = (index: number) => index !== 1;
  assert.equal(nextTabIndex("ArrowRight", 0, 3, false, enabled), 2);
  assert.equal(nextTabIndex("ArrowRight", 2, 3, true, enabled), 0);
  assert.equal(nextTabIndex("End", 0, 2, false, enabled), 0);
  assert.equal(nextTabIndex("Home", 0, 1, false, () => false), null);
  const html = renderToStaticMarkup(createElement(Tabs, {
    items: [
      { id: "one", label: "One", count: "2", attention: ", needs a decision" },
      { id: "two", label: "Two", disabledReason: ", opens later" },
      { id: "three", label: "Three", editedLabel: ", not sent" },
    ],
    value: "one", onChange: () => undefined, label: "Sections", idBase: "demo",
  }));
  assert.match(html, /id="demo-tab-two"[^>]*aria-disabled="true"/);
  assert.equal(html.match(/aria-disabled/g)?.length, 1);
  assert.match(html, /data-tone="attention">2</);
  for (const text of [", needs a decision", ", opens later", ", not sent"]) assert.ok(html.includes(text), text);
});

test("a lazy panel is empty until its tab is opened", () => {
  const panel = (active: boolean) => renderToStaticMarkup(createElement(TabPanel, { idBase: "demo", id: "one", active, lazy: true, children: "rows" }));
  assert.equal(panel(false).includes("rows"), false);
  assert.ok(panel(true).includes("rows"));
});

test("another tab or language of the same page is not leaving it", () => {
  assert.equal(pageOfUrl("/en/market/1/compete?tab=history"), "/market/1/compete");
  assert.equal(pageOfUrl("/market/1/compete#my-offer"), "/market/1/compete");
  assert.equal(pageOfUrl("/en"), "/");
  assert.equal(pageOfUrl("/entry"), "/entry");
});
