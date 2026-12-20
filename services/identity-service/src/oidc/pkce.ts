import { createHash, randomBytes } from "crypto";
import { newOpaqueId } from "./csrf";

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function createOidcState(): { state: string; nonce: string; browserBinding: string } {
  return {
    state: newOpaqueId(),
    nonce: newOpaqueId(),
    browserBinding: newOpaqueId(),
  };
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
