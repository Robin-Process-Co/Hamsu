/**
 * Main sign-in flow provisioning (D-134 §8): fresh realm, existing-realm upgrade, idempotency,
 * preserved custom executions, concurrent creation and fail-closed errors. A fake Keycloak Admin
 * API models flows, executions, requirements and raise-priority. No live IdP.
 */
import { strict as assert } from "assert";
import {
  ensureLoginFlow,
  ensureRealmSettings,
  LOGIN_FLOW_ALIAS,
  LOGIN_FLOW_PROVIDERS,
  LoginFlowProvisioningError,
  missingProviders,
  nextRaise,
  SIGN_IN_LIMITS,
  type AdminResponse,
  type KeycloakAdminApi,
} from "./keycloak-login-flow";

type Exec = { id: string; providerId: string; requirement: string; level: number };

class FakeKeycloak implements KeycloakAdminApi {
  flows: Array<{ id: string; alias: string }> = [];
  executions: Exec[] = [];
  writes: string[] = [];
  failRaise = false;
  createConflict = false;
  private seq = 0;

  constructor(existing?: { providers: string[]; requirement?: string }) {
    if (existing) {
      this.flows.push({ id: "flow-existing", alias: LOGIN_FLOW_ALIAS });
      for (const providerId of existing.providers) this.addExec(providerId, existing.requirement ?? "REQUIRED");
    }
  }

  private addExec(providerId: string, requirement: string): void {
    this.seq += 1;
    this.executions.push({ id: `exec-${this.seq}`, providerId, requirement, level: 0 });
  }

  private rows(): Array<Exec & { index: number }> {
    return this.executions.map((row, index) => ({ ...row, index }));
  }

  private res(status: number, body: unknown = null): AdminResponse {
    return { ok: status >= 200 && status < 300, status, body };
  }

  async get(path: string): Promise<AdminResponse> {
    if (path === "/authentication/flows") return this.res(200, this.flows);
    if (path === `/authentication/flows/${LOGIN_FLOW_ALIAS}/executions`) {
      return this.flows.length ? this.res(200, this.rows()) : this.res(404);
    }
    return this.res(404);
  }

  async post(path: string, body?: unknown): Promise<AdminResponse> {
    this.writes.push(`POST ${path}`);
    if (path === "/authentication/flows") {
      if (this.createConflict) {
        this.flows.push({ id: "flow-other-instance", alias: LOGIN_FLOW_ALIAS });
        return this.res(409);
      }
      this.flows.push({ id: "flow-new", alias: (body as { alias: string }).alias });
      return this.res(201);
    }
    if (path === `/authentication/flows/${LOGIN_FLOW_ALIAS}/executions/execution`) {
      this.addExec((body as { provider: string }).provider, "DISABLED");
      return this.res(201);
    }
    const raise = /^\/authentication\/executions\/([^/]+)\/raise-priority$/.exec(path);
    if (raise) {
      if (this.failRaise) return this.res(500);
      const at = this.executions.findIndex((row) => row.id === raise[1]);
      if (at > 0) [this.executions[at - 1], this.executions[at]] = [this.executions[at], this.executions[at - 1]];
      return this.res(204);
    }
    return this.res(404);
  }

  async put(path: string, body: unknown): Promise<AdminResponse> {
    this.writes.push(`PUT ${path}`);
    const update = body as { id: string; requirement: string };
    const row = this.executions.find((item) => item.id === update.id);
    if (!row) return this.res(404);
    row.requirement = update.requirement;
    return this.res(204);
  }

  order(): string[] {
    return this.executions.map((row) => `${row.providerId}:${row.requirement}`);
  }
}

const REQUIRED_ORDER = LOGIN_FLOW_PROVIDERS.map((provider) => `${provider}:REQUIRED`);

async function main(): Promise<void> {
  // Fresh realm: flow created, all three steps added, REQUIRED and ordered, id returned in one run.
  {
    const kc = new FakeKeycloak();
    const id = await ensureLoginFlow(kc);
    assert.equal(id, "flow-new", "fresh realm binds the new flow in the same startup");
    assert.deepEqual(kc.order(), REQUIRED_ORDER);
  }

  // Existing realm provisioned by the earlier code (password, OTP): the note is added and moved
  // first; the flow is not recreated.
  {
    const kc = new FakeKeycloak({ providers: ["auth-username-password-form", "hamsu-login-otp"] });
    const id = await ensureLoginFlow(kc);
    assert.equal(id, "flow-existing");
    assert.deepEqual(kc.order(), REQUIRED_ORDER);
    assert.ok(!kc.writes.includes("POST /authentication/flows"), "existing flow is never recreated");
  }

  // Idempotent: a converged flow causes no writes.
  {
    const kc = new FakeKeycloak({ providers: [...LOGIN_FLOW_PROVIDERS] });
    await ensureLoginFlow(kc);
    assert.deepEqual(kc.writes, [], "second run is read-only");
  }

  // Wrong order and a non-required step are corrected.
  {
    const kc = new FakeKeycloak({
      providers: ["hamsu-login-otp", "auth-username-password-form", "hamsu-login-transaction-note"],
      requirement: "ALTERNATIVE",
    });
    await ensureLoginFlow(kc);
    assert.deepEqual(kc.order(), REQUIRED_ORDER);
  }

  // A step the flow owner added is preserved, and stays after the transaction note.
  {
    const kc = new FakeKeycloak({ providers: ["custom-audit", "auth-username-password-form", "hamsu-login-otp"] });
    await ensureLoginFlow(kc);
    assert.deepEqual(kc.order(), [
      "hamsu-login-transaction-note:REQUIRED",
      "custom-audit:REQUIRED",
      "auth-username-password-form:REQUIRED",
      "hamsu-login-otp:REQUIRED",
    ]);
  }

  // Another instance created the flow first (409): its flow is used.
  {
    const kc = new FakeKeycloak();
    kc.createConflict = true;
    assert.equal(await ensureLoginFlow(kc), "flow-other-instance");
  }

  // Fail closed when the order cannot be corrected.
  {
    const kc = new FakeKeycloak({ providers: ["auth-username-password-form", "hamsu-login-otp"] });
    kc.failRaise = true;
    await assert.rejects(
      () => ensureLoginFlow(kc),
      (err: unknown) => err instanceof LoginFlowProvisioningError && err.step === "reorder",
    );
  }

  // Planner units.
  assert.deepEqual(missingProviders([{ providerId: "hamsu-login-otp", level: 0 }]), [
    "hamsu-login-transaction-note",
    "auth-username-password-form",
  ]);
  assert.equal(nextRaise(LOGIN_FLOW_PROVIDERS.map((providerId, index) => ({ providerId, index, level: 0 }))), null);
  assert.equal(
    nextRaise([
      { id: "a", providerId: "auth-username-password-form", index: 0, level: 0 },
      { id: "b", providerId: "hamsu-login-transaction-note", index: 1, level: 0 },
      { id: "c", providerId: "hamsu-login-otp", index: 2, level: 0 },
    ])?.id,
    "b",
  );
  // Nested sub-flow executions do not count as top-level steps.
  assert.deepEqual(
    missingProviders([
      { providerId: "hamsu-login-transaction-note", level: 1 },
      { providerId: "auth-username-password-form", level: 0 },
      { providerId: "hamsu-login-otp", level: 0 },
    ]),
    ["hamsu-login-transaction-note"],
  );

  await realmSettings();
  await tokenIssuance();
  console.log("keycloak-login-flow tests ok");
}

/** The limits are set beside what the realm holds already, and a realm that does not keep them is an error. */
async function realmSettings(): Promise<void> {
  const realm = (keeps: boolean, status = 204) => {
    let stored: Record<string, unknown> = { realm: "hamsu-main", accessTokenLifespan: 900, bruteForceProtected: false };
    const api: KeycloakAdminApi = {
      get: async () => ({ ok: true, status: 200, body: { ...stored } }),
      post: async () => assert.fail("nothing is created"),
      put: async (path, body) => {
        assert.equal(path, "");
        assert.deepEqual(body, { loginTheme: "hamsu", ...SIGN_IN_LIMITS }, "nothing else is sent");
        if (keeps) stored = { ...stored, ...(body as Record<string, unknown>) };
        return { ok: status < 300, status, body: null };
      },
    };
    return { api, stored: () => stored };
  };
  const good = realm(true);
  await ensureRealmSettings(good.api);
  await ensureRealmSettings(good.api);
  assert.deepEqual(good.stored(), { realm: "hamsu-main", accessTokenLifespan: 900, loginTheme: "hamsu", ...SIGN_IN_LIMITS });
  await assert.rejects(() => ensureRealmSettings(realm(false).api), /login_flow_verify_realm/);
  await assert.rejects(() => ensureRealmSettings(realm(true, 403).api), /login_flow_update_realm/);
}

/** Token issuance never calls legacy Token Exchange V1 and fails closed without a password. */
async function tokenIssuance(): Promise<void> {
  process.env.KEYCLOAK_BASE_URL = "http://keycloak.test:8080";
  process.env.KEYCLOAK_CLIENT_SECRET = "test-only-client-secret";
  const { KeycloakService } = await import("./keycloak.service");
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = String(init?.body ?? "");
    calls.push(new URLSearchParams(body).get("grant_type") ?? "");
    return new Response(
      JSON.stringify({ access_token: "a", refresh_token: "r", expires_in: 900, refresh_expires_in: 43200 }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  try {
    const keycloak = new KeycloakService();
    const bundle = await keycloak.issueUserTokens({ keycloakSubject: "sub-1", email: "a@example.test", password: "x" });
    assert.equal(bundle.keycloakSubject, "sub-1");
    assert.deepEqual(calls, ["password"], "registration uses the password it just set, once");
    calls.length = 0;
    await assert.rejects(() => keycloak.issueUserTokens({ keycloakSubject: "sub-1", email: "a@example.test" }));
    assert.deepEqual(calls, [], "no Keycloak call and no token exchange without a password");
  } finally {
    globalThis.fetch = realFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
