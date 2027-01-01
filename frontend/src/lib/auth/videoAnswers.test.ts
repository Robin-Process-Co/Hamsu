import assert from "node:assert/strict";
import test from "node:test";
import { startMobileOwnershipMatch, submitVisualKyc, VerificationRequestError } from "./api";

process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.test";

/** The code the page gets when the command is answered like this; null when it counts as done. */
async function codeOf(answer: () => Response, send: () => Promise<unknown>): Promise<string | null> {
  const real = globalThis.fetch;
  globalThis.fetch = async (_url, init) => (init?.method === "POST" ? answer() : Response.json({ csrfToken: "synthetic" }));
  try {
    await send();
    return null;
  } catch (err) {
    assert.ok(err instanceof VerificationRequestError);
    return err.code;
  } finally {
    globalThis.fetch = real;
  }
}
const video = () => submitVisualKyc({ video: new File(["synthetic"], "v.mp4", { type: "video/mp4" }), birthDate: "1370/01/15", serialNumber: "SYNTHETIC9" });
const page = (status: number) => () => new Response("<html></html>", { status, headers: { "Content-Type": "text/html" } });

test("an answer to a video that is not the service's own leaves the result open", async () => {
  for (const status of [200, 400, 403, 408, 429, 502, 504, 524]) assert.equal(await codeOf(page(status), video), "OUTCOME_UNKNOWN", String(status));
  assert.equal(await codeOf(() => { throw new TypeError("lost"); }, video), "OUTCOME_UNKNOWN");
});

test("what is certain keeps its own words", async () => {
  assert.equal(await codeOf(page(413), video), "VIDEO_TOO_LARGE", "refused by the edge before the service");
  assert.equal(await codeOf(page(401), video), "REQUEST_FAILED", "the page goes to sign-in by the status");
  assert.equal(await codeOf(() => Response.json({ code: "VISUAL_KYC_NOT_COMPARED" }, { status: 422 }), video), "VISUAL_KYC_NOT_COMPARED");
  assert.equal(await codeOf(() => Response.json({ caseStatus: "under_review" }), video), null);
});

test("the other steps are as before", async () => {
  assert.equal(await codeOf(page(408), () => startMobileOwnershipMatch()), "REQUEST_FAILED");
  assert.equal(await codeOf(page(504), () => startMobileOwnershipMatch()), "OUTCOME_UNKNOWN");
});
