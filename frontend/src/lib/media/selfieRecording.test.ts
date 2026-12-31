import assert from "node:assert/strict";
import test from "node:test";
import { SELFIE_BITS_PER_SECOND, SELFIE_MAX_BYTES, SELFIE_SECONDS, brightnessOf, selfieAdvice, selfieFile, selfieKind, selfieProblem } from "./selfieRecording";

const named = (name: string) => Object.assign(new Error("synthetic"), { name });

test("MP4 comes before WebM, and only with a codec that the server accepts", () => {
  assert.equal(selfieKind(() => true), "video/mp4;codecs=avc1.42E01E");
  assert.equal(selfieKind((kind) => kind.startsWith("video/webm")), "video/webm;codecs=vp8");
  assert.equal(selfieKind((kind) => kind === "video/mp4" || kind === "video/quicktime"), null);
});

test("a recording of full length stays below the limits of the server", () => {
  assert.ok(SELFIE_SECONDS < 60);
  assert.ok((SELFIE_BITS_PER_SECOND * SELFIE_SECONDS) / 8 < 0.8 * SELFIE_MAX_BYTES);
});

test("a short, dark or glaring recording leads to advice, one at a time", () => {
  assert.equal(selfieAdvice(2999, [10]), "short");
  assert.equal(selfieAdvice(5000, [10, 12, 200]), "dark");
  assert.equal(selfieAdvice(5000, [240, 250, 120]), "bright");
  assert.equal(selfieAdvice(5000, [120, 130, 10]), null);
  assert.equal(selfieAdvice(5000, []), null);
});

test("brightness is 0 for black and 255 for white, whatever the transparency", () => {
  assert.equal(brightnessOf([0, 0, 0, 255, 0, 0, 0, 0]), 0);
  assert.ok(Math.abs(brightnessOf([255, 255, 255, 0]) - 255) < 0.001);
  assert.equal(brightnessOf([]), 0);
});

test("the file carries the plain type of its container; an empty recording is none", () => {
  const file = selfieFile([new Blob(["synthetic"])], "video/mp4;codecs=avc1.42E01E");
  assert.equal(file?.type, "video/mp4");
  assert.equal(file?.name, "selfie.mp4");
  assert.equal(selfieFile([new Blob(["synthetic"])], "video/webm;codecs=vp8")?.name, "selfie.webm");
  assert.equal(selfieFile([], "video/mp4"), null);
});

test("each camera error leads to one text", () => {
  assert.equal(selfieProblem(named("NotAllowedError")), "denied");
  assert.equal(selfieProblem(named("NotFoundError")), "missing");
  assert.equal(selfieProblem(named("NotReadableError")), "inUse");
  assert.equal(selfieProblem(named("TypeError")), "failed");
  assert.equal(selfieProblem("no error object"), "failed");
});
