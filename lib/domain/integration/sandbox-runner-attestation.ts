import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { SandboxExecutionEvidence } from "./sandbox-conformance";

export interface SandboxRunnerTrustKey {
  issuer: string;
  keyId: string;
  runnerIds: string[];
  publicKeyPem: string;
  audiences: string[];
  validFrom: string;
  validUntil: string;
  revokedAt?: string;
  status: "ACTIVE" | "REVOKED";
}
export interface SandboxAttestationPayload {
  schemaVersion: "1.0";
  issuer: string;
  runnerId: string;
  keyId: string;
  audience: string;
  executionId: string;
  artifactDigest: string;
  evidenceDigest: string;
  isolationProfile: "EPHEMERAL_NO_PROD_NETWORK";
  dataClassification: "SYNTHETIC_ONLY";
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}
export interface SignedSandboxAttestation {
  payload: SandboxAttestationPayload;
  signature: string;
}
export interface SandboxAttestationExpected {
  audience: string;
  executionId: string;
  artifactDigest: string;
  evidence: SandboxExecutionEvidence;
  now: string;
  maxAttestationTtlMs: number;
  maxClockSkewMs: number;
}
export interface SandboxAttestationNonceStore {
  /** Must atomically consume (issuer,keyId,nonce) across workers and restarts. */
  consume(input: { issuer: string; keyId: string; nonce: string; expiresAt: string; executionId: string }): Promise<"CONSUMED" | "REPLAY">;
}
export type SandboxAttestationDenial =
  | "ATTESTATION_INVALID" | "TRUST_KEY_UNAVAILABLE" | "TRUST_KEY_REVOKED"
  | "TRUST_KEY_OUTSIDE_VALIDITY" | "SIGNATURE_INVALID" | "AUDIENCE_MISMATCH"
  | "RUNNER_NOT_TRUSTED" | "EXECUTION_MISMATCH" | "ARTIFACT_MISMATCH"
  | "EVIDENCE_DIGEST_MISMATCH" | "UNSAFE_EXECUTION_CLASSIFICATION"
  | "ATTESTATION_TIME_INVALID" | "ATTESTATION_EXPIRED" | "ATTESTATION_TTL_EXCEEDED"
  | "ATTESTATION_REPLAY" | "NONCE_STORE_UNAVAILABLE" | "TRUST_STORE_UNAVAILABLE";

export type SandboxAttestationVerification =
  | { valid: true; issuer: string; runnerId: string; keyId: string; executionId: string; evidenceDigest: string }
  | { valid: false; reason: SandboxAttestationDenial };

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("NON_CANONICAL_VALUE");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  if (!value || typeof value !== "object") throw new Error("NON_CANONICAL_VALUE");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return "{" + keys.map((key) => {
    if (record[key] === undefined) throw new Error("NON_CANONICAL_VALUE");
    return JSON.stringify(key) + ":" + canonicalJson(record[key]);
  }).join(",") + "}";
}

export function sandboxEvidenceDigest(evidence: SandboxExecutionEvidence): string {
  return "sha256:" + createHash("sha256").update(canonicalJson(evidence), "utf8").digest("hex");
}

function fail(reason: SandboxAttestationDenial): SandboxAttestationVerification {
  return { valid: false, reason };
}

/** Verifies an externally signed runner statement and atomically consumes its nonce.
 * This verifies attestation claims; it does not prove the runner's isolation hardware or software.
 */
export async function verifySandboxAttestation(
  input: unknown,
  trustKeys: readonly SandboxRunnerTrustKey[],
  expected: SandboxAttestationExpected,
  nonceStore: SandboxAttestationNonceStore,
): Promise<SandboxAttestationVerification> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail("ATTESTATION_INVALID");
  const signed = input as Partial<SignedSandboxAttestation>;
  const p = signed.payload;
  if (!p || typeof p !== "object" || signed.signature === undefined ||
      p.schemaVersion !== "1.0" || !p.issuer || !p.runnerId || !p.keyId || !p.audience ||
      !p.executionId || !p.artifactDigest || !p.evidenceDigest || !p.nonce ||
      !p.issuedAt || !p.expiresAt || typeof signed.signature !== "string" ||
      !/^[A-Za-z0-9_-]{86}$/.test(signed.signature) ||
      !/^sha256:[a-f0-9]{64}$/.test(p.evidenceDigest) ||
      !/^sha256:[a-f0-9]{64}$/.test(p.artifactDigest) ||
      !/^[A-Za-z0-9_-]{22,128}$/.test(p.nonce)) return fail("ATTESTATION_INVALID");

  const key = trustKeys.find((item) => item.issuer === p.issuer && item.keyId === p.keyId);
  if (!key) return fail("TRUST_KEY_UNAVAILABLE");
  if (key.status !== "ACTIVE" || key.revokedAt) return fail("TRUST_KEY_REVOKED");
  const nowMs = Date.parse(expected.now);
  const keyStart = Date.parse(key.validFrom), keyEnd = Date.parse(key.validUntil);
  if (![nowMs, keyStart, keyEnd].every(Number.isFinite) || nowMs < keyStart || nowMs >= keyEnd)
    return fail("TRUST_KEY_OUTSIDE_VALIDITY");
  if (!key.runnerIds.includes(p.runnerId)) return fail("RUNNER_NOT_TRUSTED");
  if (!key.audiences.includes(expected.audience) || p.audience !== expected.audience)
    return fail("AUDIENCE_MISMATCH");
  if (p.executionId !== expected.executionId) return fail("EXECUTION_MISMATCH");
  if (p.artifactDigest !== expected.artifactDigest) return fail("ARTIFACT_MISMATCH");
  if (p.isolationProfile !== "EPHEMERAL_NO_PROD_NETWORK" || p.dataClassification !== "SYNTHETIC_ONLY")
    return fail("UNSAFE_EXECUTION_CLASSIFICATION");

  const issued = Date.parse(p.issuedAt), expires = Date.parse(p.expiresAt);
  if (![issued, expires, expected.maxAttestationTtlMs, expected.maxClockSkewMs].every(Number.isFinite) ||
      expected.maxAttestationTtlMs <= 0 || expected.maxClockSkewMs < 0 ||
      expires <= issued || issued > nowMs + expected.maxClockSkewMs) return fail("ATTESTATION_TIME_INVALID");
  if (issued < keyStart || issued >= keyEnd) return fail("TRUST_KEY_OUTSIDE_VALIDITY");
  if (expires <= nowMs) return fail("ATTESTATION_EXPIRED");
  if (expires - issued > expected.maxAttestationTtlMs) return fail("ATTESTATION_TTL_EXCEEDED");

  let digest: string;
  try { digest = sandboxEvidenceDigest(expected.evidence); }
  catch { return fail("ATTESTATION_INVALID"); }
  if (digest !== p.evidenceDigest) return fail("EVIDENCE_DIGEST_MISMATCH");
  if (expected.evidence.executionId !== p.executionId ||
      expected.evidence.artifactDigest !== p.artifactDigest ||
      expected.evidence.isolationProfile !== p.isolationProfile ||
      expected.evidence.dataClassification !== p.dataClassification) return fail("EXECUTION_MISMATCH");

  let validSignature = false;
  try {
    const signature = Buffer.from(signed.signature, "base64url");
    if (signature.toString("base64url") !== signed.signature || signature.length !== 64) return fail("ATTESTATION_INVALID");
    validSignature = verifySignature(null, Buffer.from(canonicalJson(p), "utf8"),
      createPublicKey(key.publicKeyPem), signature);
  } catch { return fail("ATTESTATION_INVALID"); }
  if (!validSignature) return fail("SIGNATURE_INVALID");

  try {
    const consumed = await nonceStore.consume({
      issuer: p.issuer, keyId: p.keyId, nonce: p.nonce, expiresAt: p.expiresAt, executionId: p.executionId,
    });
    if (consumed !== "CONSUMED") return fail("ATTESTATION_REPLAY");
  } catch { return fail("NONCE_STORE_UNAVAILABLE"); }

  return { valid: true, issuer: p.issuer, runnerId: p.runnerId, keyId: p.keyId,
    executionId: p.executionId, evidenceDigest: digest };
}
