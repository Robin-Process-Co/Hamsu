import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { nextTabIndex, parseTabParam } from "../../lib/ui/tabs";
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
