import { createPublicKey, verify as verifySignature } from "node:crypto";

export type GovernanceSignaturePurpose = "REGISTER_APPROVAL" | "EVIDENCE_ATTESTATION" | "APPROVAL_LIFECYCLE_EVENT" | "AUDIT_CHECKPOINT";
export type GovernancePayloadValue = string | number | boolean | null;
export type GovernanceSignaturePayload = Readonly<Record<string, GovernancePayloadValue>>;

export interface GovernanceTrustKey {
  keyId: string;
  subjectRef: string;
  publicKeyPem: string;
  roles: readonly string[];
  allowedPurposes: readonly GovernanceSignaturePurpose[];
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
}

export interface SignedGovernanceEnvelope {
  keyId: string;
  purpose: GovernanceSignaturePurpose;
  signedAt: string;
  payload: GovernanceSignaturePayload;
  signature: string;
}

export type GovernanceSignatureFailure =
  | "ENVELOPE_INVALID"
  | "PAYLOAD_INVALID"
  | "PURPOSE_MISMATCH"
  | "PAYLOAD_MISMATCH"
  | "KEY_UNKNOWN"
  | "KEY_AMBIGUOUS"
  | "KEY_NOT_YET_VALID"
  | "KEY_EXPIRED"
  | "KEY_REVOKED"
  | "SIGNER_ROLE_DENIED"
  | "SIGNATURE_ENCODING_INVALID"
  | "SIGNATURE_INVALID";

export type GovernanceSignatureVerification =
  | { valid: true; keyId: string; signerRef: string; purpose: GovernanceSignaturePurpose }
  | { valid: false; reason: GovernanceSignatureFailure };

const DOMAIN = "HELIXIS-GOVERNANCE-SIGNATURE-V1";
const PURPOSES: readonly GovernanceSignaturePurpose[] = ["REGISTER_APPROVAL", "EVIDENCE_ATTESTATION", "APPROVAL_LIFECYCLE_EVENT", "AUDIT_CHECKPOINT"];

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

/** Canonical JSON for a deliberately flat, bounded governance payload. */
export function canonicalizeGovernancePayload(
  payload: unknown,
): string | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const prototype = Object.getPrototypeOf(payload);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const entries = Object.entries(payload as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 64) return null;
  const normalized: Record<string, GovernancePayloadValue> = {};
  for (const [key, value] of entries.sort(([a], [b]) => a.localeCompare(b))) {
    if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(key)) return null;
    if (value !== null && typeof value !== "string" && typeof value !== "boolean" &&
        !(typeof value === "number" && Number.isFinite(value))) return null;
    if (typeof value === "string" && value.length > 4096) return null;
    normalized[key] = value as GovernancePayloadValue;
  }
  return JSON.stringify(normalized);
}

function failure(reason: GovernanceSignatureFailure): GovernanceSignatureVerification {
  return { valid: false, reason };
}

/**
 * Verifies a detached Ed25519 signature against an institution-supplied trust
 * snapshot. Trust entries must themselves be provisioned and protected by the
 * institution; this function does not discover or authenticate a trust root.
 */
export function verifyGovernanceSignature(
  envelope: unknown,
  trustKeys: readonly GovernanceTrustKey[],
  expectedPurpose: GovernanceSignaturePurpose,
  expectedPayload: GovernanceSignaturePayload,
  now: Date = new Date(),
  requiredRole?: string,
): GovernanceSignatureVerification {
  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) {
    return failure("ENVELOPE_INVALID");
  }
  const candidate = envelope as Record<string, unknown>;
  if (typeof candidate.keyId !== "string" || candidate.keyId.length < 1 ||
      candidate.keyId.length > 128 || !PURPOSES.includes(candidate.purpose as GovernanceSignaturePurpose) ||
      !isTimestamp(candidate.signedAt) || typeof candidate.signature !== "string") {
    return failure("ENVELOPE_INVALID");
  }
  const payload = canonicalizeGovernancePayload(candidate.payload);
  const expected = canonicalizeGovernancePayload(expectedPayload);
  if (payload === null || expected === null) return failure("PAYLOAD_INVALID");
  if (candidate.purpose !== expectedPurpose) return failure("PURPOSE_MISMATCH");
  if (payload !== expected) return failure("PAYLOAD_MISMATCH");

  const matches = trustKeys.filter(key => key.keyId === candidate.keyId);
  if (matches.length === 0) return failure("KEY_UNKNOWN");
  if (matches.length !== 1) return failure("KEY_AMBIGUOUS");
  const key = matches[0];
  const signedAt = Date.parse(candidate.signedAt);
  const current = now.getTime();
  if (!key.subjectRef || !key.publicKeyPem || !Array.isArray(key.roles) ||
      !Array.isArray(key.allowedPurposes) || !isTimestamp(key.validFrom) ||
      (key.validUntil !== null && !isTimestamp(key.validUntil)) ||
      (key.revokedAt !== null && !isTimestamp(key.revokedAt))) {
    return failure("ENVELOPE_INVALID");
  }
  if (signedAt > current || signedAt < Date.parse(key.validFrom) || current < Date.parse(key.validFrom)) {
    return failure("KEY_NOT_YET_VALID");
  }
  if (key.validUntil !== null &&
      (signedAt > Date.parse(key.validUntil) || current > Date.parse(key.validUntil))) {
    return failure("KEY_EXPIRED");
  }
  if (key.revokedAt !== null && Date.parse(key.revokedAt) <= current) {
    return failure("KEY_REVOKED");
  }
  if (!key.allowedPurposes.includes(expectedPurpose) ||
      (requiredRole !== undefined && !key.roles.includes(requiredRole))) {
    return failure("SIGNER_ROLE_DENIED");
  }
  if (!/^[A-Za-z0-9_-]{86}$/.test(candidate.signature)) {
    return failure("SIGNATURE_ENCODING_INVALID");
  }

  try {
    const signature = Buffer.from(candidate.signature, "base64url");
    if (signature.toString("base64url") !== candidate.signature || signature.length !== 64) {
      return failure("SIGNATURE_ENCODING_INVALID");
    }
    const publicKey = createPublicKey(key.publicKeyPem);
    if (publicKey.asymmetricKeyType !== "ed25519") return failure("SIGNATURE_INVALID");
    const message = Buffer.from(
      DOMAIN + "\n" + expectedPurpose + "\n" + payload,
      "utf8",
    );
    if (!verifySignature(null, message, publicKey, signature)) return failure("SIGNATURE_INVALID");
  } catch {
    return failure("SIGNATURE_INVALID");
  }

  return { valid: true, keyId: key.keyId, signerRef: key.subjectRef, purpose: expectedPurpose };
}
