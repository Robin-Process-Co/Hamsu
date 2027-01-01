import { strict as assert } from "assert";
import { mkdtempSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { httpPartyTestStandingPort, requireTestParties, setPartyTestStandingPort } from "../../src/infra/party-test-standing-port";
import { forgetServiceToken } from "../../src/infra/service-token";
import { test } from "../harness";

// The adapter of the party test-standing read (Docs/proposals/trading-party-identity.md §4.10; Decision D-362).
// Identity and the token issuer are a local server here (SIMULATED).
const PARTY = "7b0e6f0a-5c1d-4e2f-9a3b-1c2d3e4f5a6b";
const OTHER = "2f1c7c0e-8a55-4c7e-b1a0-0d9e8f7a6b5c";
const SCOPE = "hamsu-participation-read";

test("party test standing adapter D-362: only an answer of the contract is read; anything else is no answer, never 'listed'", async () => {
  const listed = { contractVersion: 1, partyId: PARTY, syntheticTest: true };
  let answer: { status: number; body: unknown } = { status: 200, body: listed };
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
    await assert.rejects(httpPartyTestStandingPort.isTestParty(PARTY), unreadable);
    // An address without the service identity: no answer, and identity is not called without a token.
    process.env.IDENTITY_INTERNAL_URL = origin;
    await assert.rejects(httpPartyTestStandingPort.isTestParty(PARTY), unreadable);
    assert.deepEqual([seen.length, tokens], [0, 0]);

    Object.assign(process.env, { CONFIG_READ_TOKEN_URL: `${origin}/token`, CONFIG_READ_CLIENT_ID: "svc-competition-service", CONFIG_READ_CLIENT_SECRET_FILE: secretFile });
    assert.equal(await httpPartyTestStandingPort.isTestParty(PARTY), true);
    assert.deepEqual(seen, [[`/internal/identity/party-test-standing/${PARTY}`, "Bearer test-token-1"]]);
    // Identity answers the id in lower case whatever the caller wrote.
    assert.equal(await httpPartyTestStandingPort.isTestParty(PARTY.toUpperCase()), true);
    answer = { status: 200, body: { ...listed, syntheticTest: false } };
    assert.equal(await httpPartyTestStandingPort.isTestParty(PARTY), false);
    assert.equal(tokens, 1);

    const noAnswers: Array<{ status: number; body: unknown }> = [
      // Another status, also with a body that would be an answer.
      { status: 404, body: listed }, { status: 403, body: listed }, { status: 500, body: listed }, { status: 503, body: listed }, { status: 201, body: listed },
      // Not the contract.
      { status: 200, body: "not json" }, { status: 200, body: "null" }, { status: 200, body: {} },
      { status: 200, body: { ...listed, contractVersion: 2 } }, { status: 200, body: { ...listed, contractVersion: "1" } }, { status: 200, body: { partyId: PARTY, syntheticTest: true } },
      { status: 200, body: { ...listed, partyId: OTHER } }, { status: 200, body: { ...listed, partyId: 7 } }, { status: 200, body: { contractVersion: 1, syntheticTest: true } },
      // No exact boolean.
      { status: 200, body: { contractVersion: 1, partyId: PARTY } }, { status: 200, body: { ...listed, syntheticTest: "true" } },
      { status: 200, body: { ...listed, syntheticTest: 1 } }, { status: 200, body: { ...listed, syntheticTest: null } },
    ];
    for (const next of noAnswers) {
      answer = next;
      await assert.rejects(httpPartyTestStandingPort.isTestParty(PARTY), unreadable, JSON.stringify(next));
    }
    assert.equal(tokens, 1);

    // 401: no answer, and the next call asks for a new token.
    answer = { status: 401, body: listed };
    await assert.rejects(httpPartyTestStandingPort.isTestParty(PARTY), unreadable);
    answer = { status: 200, body: listed };
    assert.equal(await httpPartyTestStandingPort.isTestParty(PARTY), true);
    assert.deepEqual([tokens, seen[seen.length - 1][1]], [2, "Bearer test-token-2"]);

    // Identity does not answer at all.
    await new Promise((resolve) => server.close(resolve));
    await assert.rejects(httpPartyTestStandingPort.isTestParty(PARTY), unreadable);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    forgetServiceToken(SCOPE);
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("party test standing gate D-362: every party is asked once; it stops at the first that is not listed; nothing is asked where the environment's own gates decide", async () => {
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  setPartyTestStandingPort({ async isTestParty(partyId) { asked.push(partyId); return partyId === PARTY; } });
  const code = (work: Promise<unknown>) => work.then(() => "ok", (e: { code?: string }) => e.code);
  try {
    process.env.HAMSU_APP_ENV = "stage";
    assert.equal(await code(requireTestParties([PARTY, PARTY])), "ok");
    assert.deepEqual(asked, [PARTY]);
    assert.equal(await code(requireTestParties([PARTY, OTHER])), "SYNTHETIC_ACCOUNT_REQUIRED");
    assert.equal(await code(requireTestParties([OTHER, PARTY])), "SYNTHETIC_ACCOUNT_REQUIRED");
    assert.equal(await code(requireTestParties([])), "ok");
    asked.length = 0;
    for (const name of ["development", "production"]) {
      process.env.HAMSU_APP_ENV = name;
      assert.equal(await code(requireTestParties([OTHER])), "ok");
    }
    assert.equal(asked.length, 0);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
