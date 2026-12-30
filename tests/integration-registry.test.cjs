const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateIntegrationRegistration,
  transitionIntegrationRegistration,
  IntegrationLifecycleError,
} = require("../.test-dist/lib/domain/integration/integration-registry.js");

const record = (overrides = {}) => ({
  registrationId: "reg-1", tenantId: "tenant-a", organizationRef: "org-a",
  facilityRefs: ["facility-1", "facility-2"], publisherRef: "publisher-a",
  integrationRef: "ehr-connector", connectorVersion: "1.2.0",
  environment: "SANDBOX", state: "REGISTERED", stateVersion: 1,
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  ...overrides,
});
const actor = (overrides = {}) => ({
  actorRef: "actor-1", tenantId: "tenant-a", organizationRefs: ["org-a"],
  facilityRefs: ["facility-1", "facility-2"], capabilities: ["INTEGRATION_MANAGE"],
  ...overrides,
});
const command = (overrides = {}) => ({
  action: "ACTIVATE", expectedStateVersion: 1, idempotencyKey: "request-1",
  reason: "Enable approved sandbox registration", ...overrides,
});
const productionGates = () => ({
  certification: {
    status: "CERTIFIED", publisherRef: "publisher-a", integrationRef: "ehr-connector",
    connectorVersion: "1.2.0", evidenceRef: "cert-evidence-1",
    expiresAt: "2027-12-01T00:00:00.000Z",
  },
  authorization: {
    status: "AUTHORIZED", tenantId: "tenant-a", organizationRef: "org-a",
    facilityRefs: ["facility-1", "facility-2"], integrationRef: "ehr-connector",
    connectorVersion: "1.2.0", evidenceRef: "auth-evidence-1",
    expiresAt: "2027-12-01T00:00:00.000Z",
  },
});
const now = "2026-12-29T12:00:00.000Z";
const denied = (fn, code) => assert.throws(fn, (error) =>
  error instanceof IntegrationLifecycleError && error.code === code);

test("accepts a well-formed tenant and facility scoped registration", () =>
  assert.deepEqual(validateIntegrationRegistration(record()), []));
test("rejects duplicate facility scope and invalid version", () => {
  const issues = validateIntegrationRegistration(record({ facilityRefs: ["facility-1", "facility-1"], stateVersion: 0 }));
  assert.ok(issues.includes("FACILITY_REFS_MUST_BE_NONEMPTY_UNIQUE"));
  assert.ok(issues.includes("STATE_VERSION_INVALID"));
});
test("activates a sandbox registration and appends a versioned event", () => {
  const result = transitionIntegrationRegistration(record(), command(), actor(), now);
  assert.equal(result.registration.state, "ACTIVE");
  assert.equal(result.registration.stateVersion, 2);
  assert.equal(result.event.actorRef, "actor-1");
  assert.equal(result.event.fromState, "REGISTERED");
  assert.equal(result.event.toState, "ACTIVE");
});
test("denies cross-tenant actor context", () =>
  denied(() => transitionIntegrationRegistration(record(), command(), actor({ tenantId: "tenant-b" }), now), "TENANT_SCOPE_DENIED"));
test("denies organization outside actor membership", () =>
  denied(() => transitionIntegrationRegistration(record(), command(), actor({ organizationRefs: ["org-b"] }), now), "ORGANIZATION_SCOPE_DENIED"));
test("denies a registration containing a facility outside actor scope", () =>
  denied(() => transitionIntegrationRegistration(record(), command(), actor({ facilityRefs: ["facility-1"] }), now), "FACILITY_SCOPE_DENIED"));
test("denies actors without integration management capability", () =>
  denied(() => transitionIntegrationRegistration(record(), command(), actor({ capabilities: [] }), now), "CAPABILITY_DENIED"));
test("rejects stale state versions", () =>
  denied(() => transitionIntegrationRegistration(record(), command({ expectedStateVersion: 2 }), actor(), now), "VERSION_CONFLICT"));
test("rejects duplicate or blank transition reason and invalid idempotency key", () => {
  denied(() => transitionIntegrationRegistration(record(), command({ reason: " " }), actor(), now), "REASON_REQUIRED");
  denied(() => transitionIntegrationRegistration(record(), command({ idempotencyKey: " " }), actor(), now), "IDEMPOTENCY_KEY_INVALID");
});
test("rejects invalid lifecycle transitions and terminal retirement", () => {
  denied(() => transitionIntegrationRegistration(record({ state: "REVOKED" }), command(), actor(), now), "TRANSITION_NOT_ALLOWED");
  denied(() => transitionIntegrationRegistration(record({ state: "RETIRED" }), command(), actor(), now), "TRANSITION_NOT_ALLOWED");
});
test("allows suspension then resume with optimistic version checks", () => {
  const active = record({ state: "ACTIVE", stateVersion: 2 });
  const suspended = transitionIntegrationRegistration(active, command({ action: "SUSPEND", expectedStateVersion: 2 }), actor(), now);
  const resumed = transitionIntegrationRegistration(suspended.registration,
    command({ action: "RESUME", expectedStateVersion: 3, idempotencyKey: "request-2" }), actor(), now);
  assert.equal(resumed.registration.state, "ACTIVE");
  assert.equal(resumed.registration.stateVersion, 4);
});
test("production activation requires both certification and institution authorization", () => {
  const prod = record({ environment: "PRODUCTION" });
  denied(() => transitionIntegrationRegistration(prod, command(), actor(), now), "PRODUCTION_CERTIFICATION_REQUIRED");
  const gates = productionGates();
  denied(() => transitionIntegrationRegistration(prod, command(), actor(), now, gates.certification), "PRODUCTION_AUTHORIZATION_REQUIRED");
  const result = transitionIntegrationRegistration(prod, command(), actor(), now, gates.certification, gates.authorization);
  assert.equal(result.registration.state, "ACTIVE");
});
test("production certification must match exact publisher, integration and connector version", () => {
  const gates = productionGates();
  gates.certification.connectorVersion = "2.0.0";
  denied(() => transitionIntegrationRegistration(record({ environment: "PRODUCTION" }), command(), actor(), now,
    gates.certification, gates.authorization), "PRODUCTION_CERTIFICATION_REQUIRED");
});
test("production authorization must match exact tenant, organization and facility scope", () => {
  const gates = productionGates();
  gates.authorization.facilityRefs = ["facility-1"];
  denied(() => transitionIntegrationRegistration(record({ environment: "PRODUCTION" }), command(), actor(), now,
    gates.certification, gates.authorization), "PRODUCTION_GATE_SCOPE_MISMATCH");
});
test("expired production gate attestations block activation", () => {
  const gates = productionGates();
  gates.certification.expiresAt = now;
  denied(() => transitionIntegrationRegistration(record({ environment: "PRODUCTION" }), command(), actor(), now,
    gates.certification, gates.authorization), "PRODUCTION_GATE_EXPIRED");
});
test("lifecycle transition preserves source registration and facility collection", () => {
  const original = record();
  const result = transitionIntegrationRegistration(original, command(), actor(), now);
  assert.equal(original.state, "REGISTERED");
  assert.equal(original.stateVersion, 1);
  assert.notEqual(result.registration.facilityRefs, original.facilityRefs);
});
test("revocation is terminal except administrative retirement", () => {
  const revoked = transitionIntegrationRegistration(record({ state: "ACTIVE", stateVersion: 2 }),
    command({ action: "REVOKE", expectedStateVersion: 2 }), actor(), now);
  assert.equal(revoked.registration.state, "REVOKED");
  denied(() => transitionIntegrationRegistration(revoked.registration, command({ expectedStateVersion: 3 }), actor(), now), "TRANSITION_NOT_ALLOWED");
});
