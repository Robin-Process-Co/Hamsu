import { strict as assert } from "assert";
import { mkdtempSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { httpPartyStandingPort } from "../../src/infra/party-standing-port";
import { forgetServiceToken } from "../../src/infra/service-token";
import { test } from "../harness";

// The adapter of the party-standing read (Docs/proposals/trading-party-identity.md §4.5; owner
// amendment of 2026-12-30 to Decision D-291). Identity and the token issuer are a local server
// here (SIMULATED); the real route is proven by the pair test of the two services.
const PARTY = "7b0e6f0a-5c1d-4e2f-9a3b-1c2d3e4f5a6b";
const SCOPE = "hamsu-party-standing-read";

test("party standing adapter: only an answer of the contract is read; anything else is no answer, never 'clear'", async () => {
  const clear = { contractVersion: 1, partyId: PARTY, standing: "clear", reasons: [] as string[] };
  const held = { ...clear, standing: "held", reasons: ["IDENTITY_NOT_VERIFIED", "TRADING_PARTY_SUPERSEDED"] };
  let answer: { status: number; body: unknown } = { status: 200, body: clear };
  let tokens = 0;
  const seen: Array<[string | undefined, string | undefined]> = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/token") {
      tokens += 1;
      return void res.end(JSON.stringify({ access_token: `test-token-${tokens}`, expires_in: 300 }));
    }
    seen.push([req.url, req.headers.authorization]);
    res.statusCode = answer.status;
    res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const secretFile = join(mkdtempSync(join(tmpdir(), "competition-test-")), "client-secret");
  writeFileSync(secretFile, "not-a-real-secret\n");
  const NAMES = ["IDENTITY_INTERNAL_URL", "CONFIG_READ_TOKEN_URL", "CONFIG_READ_CLIENT_ID", "CONFIG_READ_CLIENT_SECRET_FILE"];
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const unreadable = /cannot be read/;
  try {
    for (const name of NAMES) delete process.env[name];
    forgetServiceToken(SCOPE);
    // No address of identity: no answer, and no call.
    await assert.rejects(httpPartyStandingPort.standing(PARTY), unreadable);
    // An address without the service identity: no answer, and identity is not called without a token.
    process.env.IDENTITY_INTERNAL_URL = origin;
    await assert.rejects(httpPartyStandingPort.standing(PARTY), unreadable);
    assert.deepEqual([seen.length, tokens], [0, 0]);

    Object.assign(process.env, { CONFIG_READ_TOKEN_URL: `${origin}/token`, CONFIG_READ_CLIENT_ID: "svc-competition-service", CONFIG_READ_CLIENT_SECRET_FILE: secretFile });
    assert.deepEqual(await httpPartyStandingPort.standing(PARTY), { standing: "clear" });
    assert.deepEqual(seen, [[`/internal/identity/party-standing/${PARTY}`, "Bearer test-token-1"]]);
    // Identity answers the id in lower case whatever the caller wrote.
    assert.deepEqual(await httpPartyStandingPort.standing(PARTY.toUpperCase()), { standing: "clear" });
    answer = { status: 200, body: held };
    assert.deepEqual(await httpPartyStandingPort.standing(PARTY), { standing: "held", reasons: held.reasons });
    assert.equal(tokens, 1);

    const noAnswers: Array<{ status: number; body: unknown }> = [
      // Another status, also with a body that would be an answer.
      { status: 404, body: { code: "PARTY_NOT_FOUND" } }, { status: 403, body: clear }, { status: 500, body: clear }, { status: 503, body: clear }, { status: 204, body: "" },
      // Not the contract.
      { status: 200, body: "not json" }, { status: 200, body: "null" }, { status: 200, body: {} },
      { status: 200, body: { ...clear, contractVersion: 2 } }, { status: 200, body: { ...clear, contractVersion: "1" } },
      { status: 200, body: { ...clear, partyId: "2f1c7c0e-8a55-4c7e-b1a0-0d9e8f7a6b5c" } }, { status: 200, body: { ...clear, partyId: 7 } },
      { status: 200, body: { contractVersion: 1, partyId: PARTY, standing: "clear" } }, { status: 200, body: { ...clear, reasons: "none" } },
      // "clear" with a reason, "held" without one, another word, a reason that is no reason name.
      { status: 200, body: { ...clear, reasons: ["IDENTITY_NOT_VERIFIED"] } }, { status: 200, body: { ...held, reasons: [] } },
      { status: 200, body: { ...clear, standing: "ok" } }, { status: 200, body: { ...clear, standing: true } },
      { status: 200, body: { ...held, reasons: ["IDENTITY_NOT_VERIFIED", "a person's name"] } }, { status: 200, body: { ...held, reasons: [7] } },
      { status: 200, body: { ...held, reasons: ["NO"] } },
    ];
    for (const next of noAnswers) {
      answer = next;
      await assert.rejects(httpPartyStandingPort.standing(PARTY), unreadable, JSON.stringify(next));
    }
    assert.equal(tokens, 1);

    // 401: no answer, and the next call asks for a new token.
    answer = { status: 401, body: clear };
    await assert.rejects(httpPartyStandingPort.standing(PARTY), unreadable);
    answer = { status: 200, body: clear };
    assert.deepEqual(await httpPartyStandingPort.standing(PARTY), { standing: "clear" });
    assert.deepEqual([tokens, seen[seen.length - 1][1]], [2, "Bearer test-token-2"]);

    // Identity does not answer at all.
    await new Promise((resolve) => server.close(resolve));
    await assert.rejects(httpPartyStandingPort.standing(PARTY), unreadable);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    forgetServiceToken(SCOPE);
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
