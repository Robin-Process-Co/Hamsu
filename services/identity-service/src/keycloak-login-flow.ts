/**
 * Provisioning of the main-plane ordinary sign-in flow (D-134 §8, `hamsu-main-browser`).
 *
 * The flow must run, in this order:
 * 1. `hamsu-login-transaction-note`: stores the `login_transaction` query parameter of the initial
 *    authorization request. It must run before any form, because later form posts no longer carry it.
 * 2. `auth-username-password-form`: Keycloak verifies the password.
 * 3. `hamsu-login-otp`: the Hamsu OTP policy through the private login-transaction API.
 *
 * Provisioning is idempotent and converges both a fresh realm and an existing realm. It never
 * deletes or recreates the flow and leaves executions it does not manage in place.
 */

export const LOGIN_FLOW_ALIAS = "hamsu-main-browser";

/** Managed top-level executions, in required execution order. */
export const LOGIN_FLOW_PROVIDERS = [
  "hamsu-login-transaction-note",
  "auth-username-password-form",
  "hamsu-login-otp",
] as const;

export type FlowExecution = {
  id?: string;
  providerId?: string;
  requirement?: string;
  level?: number;
  index?: number;
  [key: string]: unknown;
};

export type AdminResponse = { ok: boolean; status: number; body: unknown };

/** Minimal Keycloak Admin REST surface used here; paths are relative to `/admin/realms/{realm}`. */
export type KeycloakAdminApi = {
  get(path: string): Promise<AdminResponse>;
  post(path: string, body?: unknown): Promise<AdminResponse>;
  put(path: string, body: unknown): Promise<AdminResponse>;
};

export type KeycloakUserApi = KeycloakAdminApi & { delete(path: string): Promise<AdminResponse> };

export class LoginFlowProvisioningError extends Error {
  constructor(readonly step: string, readonly status?: number) {
    super(`login_flow_${step}`);
    this.name = "LoginFlowProvisioningError";
  }
}

/** The same limits as the Admin realm (admin-idp-clients-provision.sh). A lockout is always temporary. */
export const SIGN_IN_LIMITS = {
  bruteForceProtected: true,
  permanentLockout: false,
  failureFactor: 5,
  waitIncrementSeconds: 60,
  maxFailureWaitSeconds: 900,
  maxDeltaTimeSeconds: 43_200,
} as const;

/**
 * Sets the sign-in theme and limits on a fresh or an existing realm, and proves them by reading them back.
 * Only these settings are sent: Keycloak keeps every other one, also one that somebody changes meanwhile.
 */
export async function ensureRealmSettings(api: KeycloakAdminApi): Promise<void> {
  const settings = { loginTheme: "hamsu", ...SIGN_IN_LIMITS };
  const updated = await api.put("", settings);
  if (!updated.ok) throw new LoginFlowProvisioningError("update_realm", updated.status);
  const read = await api.get("");
  if (!read.ok || typeof read.body !== "object" || read.body === null) throw new LoginFlowProvisioningError("verify_realm", read.status);
  const stored = read.body as Record<string, unknown>;
  for (const [name, value] of Object.entries(settings)) {
    if (stored[name] !== value) throw new LoginFlowProvisioningError("verify_realm");
  }
}

/**
 * Forgets the failed sign-ins of one account, so that somebody who has just set a new password need not
 * wait. Returns false when Keycloak refused; the new password then works after the wait.
 */
export async function forgetFailedSignIns(api: Pick<KeycloakUserApi, "delete">, userId: string): Promise<boolean> {
  return (await api.delete(`/attack-detection/brute-force/users/${encodeURIComponent(userId)}`)).ok;
}

/** Top-level executions in their current execution order. */
export function topLevel(executions: FlowExecution[]): FlowExecution[] {
  return executions
    .map((execution, position) => ({ execution, position }))
    .filter(({ execution }) => (execution.level ?? 0) === 0)
    .sort((a, b) => (a.execution.index ?? a.position) - (b.execution.index ?? b.position))
    .map(({ execution }) => execution);
}

/**
 * The next execution to move one place earlier, or null when the order is correct.
 * The transaction note must be first of all top-level executions; the password form must run
 * before the Hamsu OTP. Executions the flow owner added are otherwise left where they are.
 */
export function nextRaise(executions: FlowExecution[]): FlowExecution | null {
  const rows = topLevel(executions);
  const position = (provider: string) => rows.findIndex((row) => row.providerId === provider);
  const [note, password, otp] = LOGIN_FLOW_PROVIDERS;
  if (position(note) > 0) return rows[position(note)];
  if (position(password) > position(otp)) return rows[position(password)];
  return null;
}

/** Managed providers that are not yet top-level executions of the flow. */
export function missingProviders(executions: FlowExecution[]): string[] {
  const present = new Set(topLevel(executions).map((row) => row.providerId));
  return LOGIN_FLOW_PROVIDERS.filter((provider) => !present.has(provider));
}

const MAX_REORDER_STEPS = 20;

/**
 * Ensures the flow exists, holds the three managed executions as REQUIRED and in the required
 * order, and returns its id. Fails closed with {@link LoginFlowProvisioningError} instead of
 * returning a flow that would let sign-in skip the Hamsu policy.
 */
export async function ensureLoginFlow(api: KeycloakAdminApi): Promise<string> {
  const flowsPath = "/authentication/flows";
  const executionsPath = `${flowsPath}/${LOGIN_FLOW_ALIAS}/executions`;

  const findFlowId = async (): Promise<string | undefined> => {
    const flows = await api.get(flowsPath);
    if (!flows.ok) throw new LoginFlowProvisioningError("list_flows", flows.status);
    const rows = Array.isArray(flows.body) ? (flows.body as Array<{ id?: string; alias?: string }>) : [];
    return rows.find((row) => row.alias === LOGIN_FLOW_ALIAS)?.id;
  };
  const readExecutions = async (): Promise<FlowExecution[]> => {
    const res = await api.get(executionsPath);
    if (!res.ok) throw new LoginFlowProvisioningError("list_executions", res.status);
    return Array.isArray(res.body) ? (res.body as FlowExecution[]) : [];
  };

  let flowId = await findFlowId();
  if (!flowId) {
    const created = await api.post(flowsPath, {
      alias: LOGIN_FLOW_ALIAS,
      description: "Hamsu login transaction, password, then Hamsu OTP",
      providerId: "basic-flow",
      topLevel: true,
      builtIn: false,
    });
    // 409: another instance created it first; read it back like any other existing flow.
    if (!created.ok && created.status !== 409) {
      throw new LoginFlowProvisioningError("create_flow", created.status);
    }
    flowId = await findFlowId();
    if (!flowId) throw new LoginFlowProvisioningError("create_flow");
  }

  for (const provider of missingProviders(await readExecutions())) {
    const added = await api.post(`${executionsPath}/execution`, { provider });
    if (!added.ok) throw new LoginFlowProvisioningError("add_execution", added.status);
  }

  for (const execution of topLevel(await readExecutions())) {
    if (!LOGIN_FLOW_PROVIDERS.includes(execution.providerId as (typeof LOGIN_FLOW_PROVIDERS)[number])) continue;
    if (execution.requirement === "REQUIRED") continue;
    const updated = await api.put(executionsPath, { ...execution, requirement: "REQUIRED" });
    if (!updated.ok) throw new LoginFlowProvisioningError("set_required", updated.status);
  }

  let executions = await readExecutions();
  for (let step = 0; step < MAX_REORDER_STEPS; step += 1) {
    const raise = nextRaise(executions);
    if (!raise) break;
    if (!raise.id) throw new LoginFlowProvisioningError("reorder");
    const moved = await api.post(`/authentication/executions/${raise.id}/raise-priority`);
    if (!moved.ok) throw new LoginFlowProvisioningError("reorder", moved.status);
    executions = await readExecutions();
  }
  const finalRows = topLevel(executions);
  if (
    nextRaise(executions) ||
    missingProviders(executions).length ||
    finalRows.some(
      (row) =>
        LOGIN_FLOW_PROVIDERS.includes(row.providerId as (typeof LOGIN_FLOW_PROVIDERS)[number]) &&
        row.requirement !== "REQUIRED",
    )
  ) {
    throw new LoginFlowProvisioningError("verify");
  }
  return flowId;
}
