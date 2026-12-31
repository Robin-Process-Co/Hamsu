import assert from "node:assert/strict";
import test from "node:test";
import { submitForeignCompanyFile, submitPassportImage, submitVisualKyc } from "./api";

process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.test";

/** What leaves the browser under `field`, as the server would read it. */
async function sent(field: string, send: () => Promise<unknown>): Promise<File> {
  const real = globalThis.fetch;
  let form: FormData | null = null;
  globalThis.fetch = async (_url, init) => {
    if (init?.body instanceof FormData) form = init.body;
    return Response.json({ csrfToken: "synthetic" });
  };
  try {
    await send();
  } finally {
    globalThis.fetch = real;
  }
  const file = (form as FormData | null)?.get(field);
  assert.ok(file instanceof File, `a file under ${field}`);
  return file;
}
const own = (type: string) => new File(["synthetic"], "name-of-a-person.bin", { type });

test("a video is sent under a neutral name that ends like its type", async () => {
  for (const [type, name] of [["video/mp4", "video.mp4"], ["video/webm", "video.webm"], ["video/webm;codecs=vp8", "video.webm"]]) {
    const file = await sent("video", () => submitVisualKyc({ video: own(type), birthDate: "1370/01/15", serialNumber: "SYNTHETIC9" }));
    assert.equal(file.name, name);
  }
});

test("the image of a passport is sent under a neutral name that ends like its type", async () => {
  for (const [type, name] of [["application/pdf", "document.pdf"], ["image/jpeg", "document.jpg"], ["image/png", "document.png"]]) {
    const file = await sent("image", () => submitPassportImage(own(type)));
    assert.deepEqual([file.name, file.type], [name, type]);
  }
});

test("a company document is sent under a neutral name that ends like its type", async () => {
  for (const [type, name] of [["application/pdf", "document.pdf"], ["image/jpeg", "document.jpg"], ["image/png", "document.png"]]) {
    const file = await sent("file", () => submitForeignCompanyFile("registration", own(type)));
    assert.deepEqual([file.name, file.type], [name, type]);
  }
});

test("a type that is not accepted gets no ending", async () => {
  const file = await sent("file", () => submitForeignCompanyFile("registration", own("image/heic")));
  assert.equal(file.name, "document");
});
