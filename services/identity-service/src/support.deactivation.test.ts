/**
 * §10 incomplete-registration deactivation must stay unavailable while
 * obligation/contract/finance eligibility and D-124 authorization cannot be enforced.
 */
import assert from "assert";
import { HttpException, HttpStatus } from "@nestjs/common";
import { SupportService } from "./support.service";

function isHttp(err: unknown, status: number, code: string): boolean {
  if (!(err instanceof HttpException)) return false;
  if (err.getStatus() !== status) return false;
  const body = err.getResponse();
  if (typeof body === "object" && body && "code" in body) {
    return (body as { code: string }).code === code;
  }
  return false;
}

async function testDeactivationAlwaysUnavailable() {
  const support = new SupportService();
  await assert.rejects(
    () =>
      support.deactivateIncompleteRegistration(
        "operator-7",
        {
          userAccountId: "00000000-0000-4000-8000-000000000001",
          supportTicketId: "00000000-0000-4000-8000-000000000002",
          reason: "test",
        },
      ),
    (err: unknown) =>
      isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "DEACTIVATION_UNAVAILABLE"),
  );
}

async function main() {
  await testDeactivationAlwaysUnavailable();
  console.log("support.deactivation.test.ts: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
