import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FileField, type FileFieldLabels } from "./FileField";

const fa: FileFieldLabels = { choose: "انتخاب فایل", change: "تغییر فایل", empty: "فایلی انتخاب نشده است" };

function render(file: File | null, error?: string) {
  return renderToStaticMarkup(
    createElement(FileField, { id: "v", label: "ویدئوی سلفی", labels: fa, file, onChange: () => undefined, accept: "video/*", capture: "user", required: true, error }),
  );
}

test("the native file input stays in the page, named by the field label and described by the localized status", () => {
  const html = render(null);
  assert.match(html, /<input[^>]*type="file"/);
  assert.match(html, /<input[^>]*accept="video\/\*"/);
  assert.match(html, /<input[^>]*capture="user"/);
  assert.match(html, /<input[^>]*aria-labelledby="v-label"/);
  assert.match(html, /<input[^>]*aria-describedby="v-status"/);
  assert.match(html, /id="v-label"[^>]*>ویدئوی سلفی</);
  assert.match(html, /id="v-status"[^>]*>فایلی انتخاب نشده است</);
  assert.match(html, />انتخاب فایل</);
  assert.doesNotMatch(html, /No file chosen|Choose File/);
});

test("a chosen file shows its name and the change action; an error is announced and linked", () => {
  const file = { name: "selfie.mp4", size: 1024 } as File;
  const html = render(file, "حجم فایل زیاد است.");
  assert.match(html, /<bdi>selfie\.mp4<\/bdi>/);
  assert.match(html, />تغییر فایل</);
  assert.match(html, /aria-describedby="v-status v-error"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /role="alert"[^>]*>حجم فایل زیاد است\.</);
});
