import assert from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import { decideOfferSubmission, OFFER_SUBMISSION_INTEGRATION } from "./offer-submission.policy";

assert.equal(OFFER_SUBMISSION_INTEGRATION.operation, null);
assert.equal(OFFER_SUBMISSION_INTEGRATION.service, "competition-service");
assert.equal(OFFER_SUBMISSION_INTEGRATION.publishingService, "opportunity-service");
assert.equal(OFFER_SUBMISSION_INTEGRATION.missingBecause.startsWith("BLOCKED:"), true);

const opportunityMain = readFileSync(
  join(__dirname, "..", "..", "..", "opportunity-service", "src", "main.ts"),
  "utf8",
);
const competitionMain = readFileSync(
  join(__dirname, "..", "..", "..", "competition-service", "src", "main.ts"),
  "utf8",
);
assert.equal(opportunityMain.includes("@Post"), false);
assert.equal(competitionMain.includes("@Post"), false);
assert.equal(opportunityMain.includes("offer"), false);
assert.equal(competitionMain.includes("@Controller"), false);

assert.deepEqual(decideOfferSubmission(null), {
  allowed: false,
  code: "ELIGIBILITY_UNAVAILABLE",
});

assert.deepEqual(
  decideOfferSubmission({
    participationAllowed: false,
    blockedReasons: ["CHECK_INCOMPLETE:visual_kyc"],
    requiredChecks: [{ purpose: "visual_kyc", status: "not_started", satisfied: false }],
  }),
  { allowed: false, code: "ELIGIBILITY_BLOCKED" },
);

assert.deepEqual(
  decideOfferSubmission({
    participationAllowed: false,
    blockedReasons: ["CHECK_INCOMPLETE:signing_authority"],
    requiredChecks: [
      { purpose: "company_info", status: "passed", satisfied: true },
      { purpose: "signing_authority", status: "pending", satisfied: false },
    ],
  }),
  { allowed: false, code: "ELIGIBILITY_BLOCKED" },
);

assert.deepEqual(
  decideOfferSubmission({
    participationAllowed: true,
    blockedReasons: [],
    requiredChecks: [{ purpose: "visual_kyc", status: "approved", satisfied: true }],
  }),
  { allowed: true },
);

console.log("offer-submission.policy.test.ts: ok");
