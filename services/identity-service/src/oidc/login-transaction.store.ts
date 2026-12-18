import { randomUUID } from "crypto";
import { redisCommand, redisConsume } from "./redis-client";
import { sha256Hex } from "./pkce";

const TTL_SECONDS = 600;

export type OidcStateRecord = {
  transactionId: string;
  verifier: string;
  nonce: string;
  browserBindingHash: string;
  redirectUri: string;
  uiLocale?: "fa" | "en";
};

export type LoginTransactionRecord = {
  state: string;
  accountId: string | null;
  challengeId: string | null;
  email: string | null;
  otpVerified: boolean;
};

async function putJson(key: string, value: unknown): Promise<void> {
  const reply = await redisCommand(["SET", key, JSON.stringify(value), "EX", String(TTL_SECONDS)]);
  if (reply !== "OK") throw new Error("oidc state was not stored");
}

export async function saveLoginStart(input: {
  state: string;
  transactionId: string;
  verifier: string;
  nonce: string;
  browserBinding: string;
  redirectUri: string;
  uiLocale: "fa" | "en";
}): Promise<void> {
  const stateRecord: OidcStateRecord = {
    transactionId: input.transactionId,
    verifier: input.verifier,
    nonce: input.nonce,
    browserBindingHash: sha256Hex(input.browserBinding),
    redirectUri: input.redirectUri,
    uiLocale: input.uiLocale,
  };
  const txRecord: LoginTransactionRecord = {
    state: input.state,
    accountId: null,
    challengeId: null,
    email: null,
    otpVerified: false,
  };
  await putJson(`oidc:${input.state}`, stateRecord);
  await putJson(`oidc:tx:${input.transactionId}`, txRecord);
}

export async function consumeOidcState(state: string): Promise<OidcStateRecord | null> {
  const raw = await redisConsume(`oidc:${state}`);
  if (!raw) return null;
  return JSON.parse(raw) as OidcStateRecord;
}

export async function readLoginTransaction(
  transactionId: string,
): Promise<LoginTransactionRecord | null> {
  const raw = await redisCommand(["GET", `oidc:tx:${transactionId}`]);
  if (!raw) return null;
  return JSON.parse(raw) as LoginTransactionRecord;
}

export async function writeLoginTransaction(
  transactionId: string,
  record: LoginTransactionRecord,
): Promise<void> {
  await putJson(`oidc:tx:${transactionId}`, record);
}

export async function deleteLoginTransaction(transactionId: string): Promise<void> {
  await redisCommand(["DEL", `oidc:tx:${transactionId}`]);
}

export function newTransactionId(): string {
  return randomUUID();
}
