const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const {
  canonicalizeGovernancePayload,
  verifyGovernanceSignature,
} = require("../.test-dist/lib/server/governance/governance-signature-verifier.js");

const now = new Date("2026-12-29T12:00:00.000Z");
const payload = Object.freeze({
  registerId: "readiness-001",
  registerVersion: 7,
  profileVersion: "P30-v1",
  role: "SECURITY",
  approverRef: "institution-user-42",
  scope: "staging deployment review",
  approvedAt: "2026-12-29T11:00:00.000Z",
  approvalExpiresAt: "2027-01-29T11:00:00.000Z",
});
const pair = generateKeyPairSync("ed25519");
const trustKey = {
  keyId: "institution-security-key-01",
  subjectRef: "institution-user-42",
  publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }),
  roles: ["SECURITY"],
  allowedPurposes: ["REGISTER_APPROVAL"],
  validFrom: "2026-01-01T00:00:00.000Z",
  validUntil: "2027-12-31T23:59:59.000Z",
  revokedAt: null,
};

function signedEnvelope(overrides = {}) {
  const base = { keyId: trustKey.keyId, purpose: "REGISTER_APPROVAL",
    signedAt: "2026-12-29T11:30:00.000Z", payload, ...overrides };
  const canonical = canonicalizeGovernancePayload(base.payload);
  const message = Buffer.from("HELIXIS-GOVERNANCE-SIGNATURE-V1\n" + base.purpose + "\n" + canonical);
  return { ...base, signature: sign(null, message, pair.privateKey).toString("base64url") };
}

test("verifies a trusted Ed25519 approval bound to the exact register version and role", () => {
  const result = verifyGovernanceSignature(signedEnvelope(), [trustKey],
    "REGISTER_APPROVAL", payload, now, "SECURITY");
  assert.deepEqual(result, { valid: true, keyId: trustKey.keyId,
    signerRef: trustKey.subjectRef, purpose: "REGISTER_APPROVAL" });
});

test("canonical payload ordering is stable and unsupported nested values are rejected", () => {
  assert.equal(canonicalizeGovernancePayload({ b: 2, a: 1 }),
    canonicalizeGovernancePayload({ a: 1, b: 2 }));
  assert.equal(canonicalizeGovernancePayload({ evidence: { nested: true } }), null);
  assert.equal(canonicalizeGovernancePayload({ values: [1, 2] }), null);
});

test("rejects payload mutation and replay into another purpose", () => {
  const envelope = signedEnvelope();
  assert.equal(verifyGovernanceSignature(envelope, [trustKey], "REGISTER_APPROVAL",
    { ...payload, registerVersion: 8 }, now, "SECURITY").valid, false);
  assert.deepEqual(verifyGovernanceSignature(envelope, [trustKey], "EVIDENCE_ATTESTATION",
    payload, now), { valid: false, reason: "PURPOSE_MISMATCH" });
});

test("rejects unknown, ambiguous, expired, not-yet-valid, and revoked keys", () => {
  const envelope = signedEnvelope();
  assert.equal(verifyGovernanceSignature(envelope, [], "REGISTER_APPROVAL", payload, now).reason, "KEY_UNKNOWN");
  assert.equal(verifyGovernanceSignature(envelope, [trustKey, trustKey], "REGISTER_APPROVAL", payload, now).reason, "KEY_AMBIGUOUS");
  assert.equal(verifyGovernanceSignature(envelope, [{ ...trustKey, validUntil: "2026-12-01T00:00:00.000Z" }],
    "REGISTER_APPROVAL", payload, now).reason, "KEY_EXPIRED");
  assert.equal(verifyGovernanceSignature(envelope, [{ ...trustKey, validFrom: "2027-01-01T00:00:00.000Z" }],
    "REGISTER_APPROVAL", payload, now).reason, "KEY_NOT_YET_VALID");
  assert.equal(verifyGovernanceSignature(envelope, [{ ...trustKey, revokedAt: "2026-12-29T11:45:00.000Z" }],
    "REGISTER_APPROVAL", payload, now).reason, "KEY_REVOKED");
});

test("enforces trusted key role and purpose allow-lists", () => {
  const envelope = signedEnvelope();
  assert.equal(verifyGovernanceSignature(envelope, [{ ...trustKey, roles: ["PRIVACY"] }],
    "REGISTER_APPROVAL", payload, now, "SECURITY").reason, "SIGNER_ROLE_DENIED");
  assert.equal(verifyGovernanceSignature(envelope, [{ ...trustKey, allowedPurposes: ["EVIDENCE_ATTESTATION"] }],
    "REGISTER_APPROVAL", payload, now).reason, "SIGNER_ROLE_DENIED");
});

test("rejects malformed signature encoding and altered signature bytes", () => {
  const envelope = signedEnvelope();
  assert.equal(verifyGovernanceSignature({ ...envelope, signature: "not-base64" },
    [trustKey], "REGISTER_APPROVAL", payload, now).reason, "SIGNATURE_ENCODING_INVALID");
  const changed = envelope.signature.slice(0, -1) + (envelope.signature.endsWith("A") ? "B" : "A");
  assert.equal(verifyGovernanceSignature({ ...envelope, signature: changed },
    [trustKey], "REGISTER_APPROVAL", payload, now).reason, "SIGNATURE_INVALID");
});

test("signature timestamp must be within current trusted key validity", () => {
  const future = signedEnvelope({ signedAt: "2027-01-01T00:00:00.000Z" });
  assert.equal(verifyGovernanceSignature(future, [trustKey], "REGISTER_APPROVAL", payload, now).reason, "KEY_NOT_YET_VALID");
});
