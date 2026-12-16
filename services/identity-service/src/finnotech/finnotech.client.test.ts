import assert from "assert";
import { FinnotechClient } from "./finnotech.client";

process.env.FINNOTECH_MODE = "mock";
process.env.HAMSU_KYC_FORCE_VISUAL_AVAILABLE = "1";
delete process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE;

const client = new FinnotechClient();
assert.equal(client.resolveMode(), "mock");

async function main() {
  const matched = await client.ownershipMatch({
    nationalId: "0012345670",
    mobileE164: "+989121234567",
  });
  assert.equal(matched.outcome, "matched");
  assert.equal(matched.mode, "mock");

  const mismatched = await client.ownershipMatch({
    nationalId: "0012345679",
    mobileE164: "+989121234567",
  });
  assert.equal(mismatched.outcome, "mismatched");

  const video = Buffer.alloc(1024, 1);
  const visual = await client.submitVisualKyc({
    nationalId: "0012345670",
    birthDate: "1370-01-01",
    nationalCardSerial: "A123",
    videoBytes: video,
    contentType: "video/webm",
  });
  assert.equal(visual.outcome, "provider_accepted");
  if (visual.outcome === "provider_accepted") {
    assert.ok(typeof visual.faceMatchPercent === "number");
  }

  delete process.env.HAMSU_KYC_FORCE_VISUAL_AVAILABLE;
  process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE = "1";
  const unavailable = await client.submitVisualKyc({
    nationalId: "0012345670",
    birthDate: "1370-01-01",
    nationalCardSerial: "A123",
    videoBytes: video,
    contentType: "video/webm",
  });
  assert.equal(unavailable.outcome, "temporarily_unavailable");
  delete process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE;
  process.env.HAMSU_KYC_FORCE_VISUAL_AVAILABLE = "1";

  const tooLarge = await client.submitVisualKyc({
    nationalId: "0012345670",
    birthDate: "1370-01-01",
    nationalCardSerial: "A123",
    videoBytes: Buffer.alloc(5 * 1024 * 1024 + 1, 2),
    contentType: "video/webm",
  });
  assert.equal(tooLarge.outcome, "technical_failure");

  const kyb = await client.companyInfo({ companyRegistrationInfo: "123456" });
  assert.equal(kyb.outcome, "evidence_recorded");

  console.log("finnotech.client.test.ts: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
