const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseVerifiedSamlHandoff,
} = require("../.test-dist/lib/server/auth/saml-handoff-contract.js");

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const expected = {
  tenantId: "tenant-a",
  providerId: "hospital-a-entra",
  providerVersion: 5,
  acsUrl: "https://helixis.example.test/api/auth/saml/acs/tenant-a/hospital-a-entra",
};

function envelope(overrides = {}) {
  return {
    schemaVersion: 1,
    tenantId: expected.tenantId,
    providerId: expected.providerId,
    providerVersion: expected.providerVersion,
    spEntityId: "https://helixis.example.test/saml/sp",
    acsUrl: expected.acsUrl,
    identity: {
      issuer: "https://identity.example.test/tenant-a",
      subject: "saml-nameid-v1:YWJj",
      displayName: "Federated user",
      authenticatedAt: "2027-01-01T11:59:00Z",
      expiresAt: "2027-01-01T12:10:00Z",
    },
    ...overrides,
  };
}

function consumed(payload = envelope(), overrides = {}) {
  return {
    tenantId: expected.tenantId,
    providerId: expected.providerId,
    providerVersion: expected.providerVersion,
    authnRequestId: "_" + "A".repeat(43),
    spEntityId: payload.spEntityId ?? "https://helixis.example.test/saml/sp",
    acsUrl: expected.acsUrl,
    identityEnvelopeJson: Buffer.from(JSON.stringify(payload), "utf8").toString("base64"),
    ...overrides,
  };
}

test("accepts the exact versioned server envelope and returns only VerifiedIdentity fields", () => {
  const result = parseVerifiedSamlHandoff(consumed(), expected, NOW);
  assert.equal(result.tenantId, expected.tenantId);
  assert.equal(result.providerId, expected.providerId);
  assert.equal(result.providerVersion, expected.providerVersion);
  assert.equal(result.authnRequestId, "_" + "A".repeat(43));
  assert.deepEqual(result.identity, {
    issuer: "https://identity.example.test/tenant-a",
    subject: "saml-nameid-v1:YWJj",
    displayName: "Federated user",
    authenticatedAt: "2027-01-01T11:59:00.000Z",
    expiresAt: "2027-01-01T12:10:00.000Z",
  });
});

test("preserves only the optional assurance value defined by the current schema", () => {
  const value = envelope();
  value.identity.assuranceLevel = "urn:example:assurance:2";
  const result = parseVerifiedSamlHandoff(consumed(value), expected, NOW);
  assert.equal(result.identity.assuranceLevel, "urn:example:assurance:2");
});

test("rejects non-canonical, malformed, empty and oversized Base64 envelopes", () => {
  const valid = consumed();
  assert.throws(() => parseVerifiedSamlHandoff(
    {...valid, identityEnvelopeJson: valid.identityEnvelopeJson + "!"}, expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    {...valid, identityEnvelopeJson: valid.identityEnvelopeJson + "="}, expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    {...valid, identityEnvelopeJson: ""}, expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    {...valid, identityEnvelopeJson: "A".repeat(24 * 1024 + 4)}, expected, NOW));
});

test("rejects UTF-8 byte-order marks rather than normalizing them before JSON parsing", () => {
  const json = "\\uFEFF" + JSON.stringify(envelope());
  const valid = consumed();
  assert.throws(() => parseVerifiedSamlHandoff({
    ...valid, identityEnvelopeJson: Buffer.from(json, "utf8").toString("base64"),
  }, expected, NOW));
});

test("rejects invalid UTF-8 and non-JSON envelope bytes", () => {
  const valid = consumed();
  assert.throws(() => parseVerifiedSamlHandoff({
    ...valid, identityEnvelopeJson: Buffer.from([0xff, 0xfe, 0xfd]).toString("base64"),
  }, expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff({
    ...valid, identityEnvelopeJson: Buffer.from("not-json", "utf8").toString("base64"),
  }, expected, NOW));
});

test("rejects unknown envelope and identity fields instead of accepting IdP authorization claims", () => {
  const topLevel = envelope({groups:["tenant-admin"]});
  assert.throws(() => parseVerifiedSamlHandoff(consumed(topLevel), expected, NOW));
  const identity = envelope();
  identity.identity.groups = ["tenant-admin"];
  identity.identity.roles = ["owner"];
  identity.identity.permissions = ["clinical.patient_context.read"];
  assert.throws(() => parseVerifiedSamlHandoff(consumed(identity), expected, NOW));
});

test("requires a positive safe provider version and exact tenant/provider/ACS bindings", () => {
  for (const version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const invalidExpectation = {...expected, providerVersion:version};
    assert.throws(() => parseVerifiedSamlHandoff(consumed(), invalidExpectation, NOW));
  }
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(), {...expected, tenantId:"tenant-b"}, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(), {...expected, providerId:"another-provider"}, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(), {...expected, acsUrl:"https://attacker.example.test/callback"}, NOW));
});

test("rejects mismatched outer consume metadata and inner envelope bindings", () => {
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(envelope(), {providerVersion:4}), expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(envelope(), {tenantId:"tenant-b"}), expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(envelope(), {providerId:"other"}), expected, NOW));
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(envelope(), {authnRequestId:"not-a-request-id"}), expected, NOW));
  const wrongInnerVersion = envelope({providerVersion:4});
  assert.throws(() => parseVerifiedSamlHandoff(consumed(wrongInnerVersion), expected, NOW));
  const wrongInnerSp = envelope({spEntityId:"https://other.example.test/sp"});
  assert.throws(() => parseVerifiedSamlHandoff(
    consumed(wrongInnerSp, {spEntityId:"https://helixis.example.test/saml/sp"}), expected, NOW));
  const wrongInnerAcs = envelope({acsUrl:"https://attacker.example.test/acs"});
  assert.throws(() => parseVerifiedSamlHandoff(consumed(wrongInnerAcs), expected, NOW));
});

test("enforces Java-side identity field bounds, nonblank values and control-character rejection", () => {
  for (const [field, value] of [
    ["issuer", " "],
    ["issuer", "x".repeat(2049)],
    ["issuer", "bad\nissuer"],
    ["subject", "x".repeat(513)],
    ["subject", "not-a-canonical-saml-subject"],
    ["subject", "bad\u0000subject"],
    ["displayName", "x".repeat(161)],
    ["displayName", "bad\u007fname"],
    ["assuranceLevel", "x".repeat(513)],
  ]) {
    const valueEnvelope = envelope();
    valueEnvelope.identity[field] = value;
    assert.throws(() => parseVerifiedSamlHandoff(consumed(valueEnvelope), expected, NOW), { message: "SAML_HANDOFF_INVALID" });
  }
});

test("requires strict UTC ISO instants with valid calendar dates", () => {
  for (const invalidTime of [
    "2027-02-30T11:59:00Z",
    "2027-01-01 11:59:00Z",
    "2027-01-01T11:59:00+00:00",
    "yesterday",
  ]) {
    const value = envelope();
    value.identity.authenticatedAt = invalidTime;
    assert.throws(() => parseVerifiedSamlHandoff(consumed(value), expected, NOW));
  }
});

test("rejects future authentication, expired identity and reversed time ordering", () => {
  const future = envelope();
  future.identity.authenticatedAt = "2027-01-01T12:02:00Z";
  assert.throws(() => parseVerifiedSamlHandoff(consumed(future), expected, NOW));
  const expired = envelope();
  expired.identity.expiresAt = "2027-01-01T11:59:59Z";
  assert.throws(() => parseVerifiedSamlHandoff(consumed(expired), expected, NOW));
  const reversed = envelope();
  reversed.identity.expiresAt = "2027-01-01T11:58:00Z";
  assert.throws(() => parseVerifiedSamlHandoff(consumed(reversed), expected, NOW));
});

test("clears the decoded plaintext envelope buffer after successful parsing", () => {
  const originalFrom = Buffer.from;
  const decodedBuffers = [];
  Buffer.from = function (...args) {
    const value = originalFrom.apply(Buffer, args);
    if (typeof args[0] === "string" && args[1] === "base64") decodedBuffers.push(value);
    return value;
  };
  try {
    const result = parseVerifiedSamlHandoff(consumed(), expected, NOW);
    assert.equal(result.identity.subject, "saml-nameid-v1:YWJj");
  } finally {
    Buffer.from = originalFrom;
  }
  assert.equal(decodedBuffers.length, 1);
  assert.deepEqual(decodedBuffers[0], Buffer.alloc(decodedBuffers[0].length));
});

test("clears the decoded plaintext envelope buffer when schema validation rejects it", () => {
  const originalFrom = Buffer.from;
  const decodedBuffers = [];
  Buffer.from = function (...args) {
    const value = originalFrom.apply(Buffer, args);
    if (typeof args[0] === "string" && args[1] === "base64") decodedBuffers.push(value);
    return value;
  };
  try {
    const invalidPayload = envelope({ groups: ["not-an-authorization-source"] });
    assert.throws(() => parseVerifiedSamlHandoff(consumed(invalidPayload), expected, NOW));
  } finally {
    Buffer.from = originalFrom;
  }
  assert.equal(decodedBuffers.length, 1);
  assert.deepEqual(decodedBuffers[0], Buffer.alloc(decodedBuffers[0].length));
});
