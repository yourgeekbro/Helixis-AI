const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createOperationalTelemetryEvent,
  tryEmitOperationalTelemetry,
} = require("../.test-dist/lib/server/clinical/operational-telemetry.js");
const base = {
  occurredAt: "2026-12-29T15:00:00.000Z",
  operation: "CLAIM_PROOF_READ_ONE",
  outcome: "SUCCESS",
};
test("creates a frozen event using only bounded operational dimensions", () => {
  const event = createOperationalTelemetryEvent({ ...base, durationMs: 18 });
  assert.equal(event.schemaVersion, 1);
  assert.equal(event.eventType, "HELIXIS_OPERATIONAL_TELEMETRY");
  assert.equal(event.durationMs, 18);
  assert.equal(Object.isFrozen(event), true);
  const serialized = JSON.stringify(event);
  for (const forbidden of [
    "tenantId", "subjectRef", "patientId", "proofId", "claimId",
    "assertionId", "requestId", "actor", "issuer", "subject", "cursor",
    "query", "token", "payload", "exception",
  ]) {
    assert.equal(serialized.includes(forbidden), false);
  }
});
test("accepts only the fixed operation and outcome vocabulary", () => {
  assert.throws(() => createOperationalTelemetryEvent({
    ...base, operation: "CLAIM_PROOF_READ_FOR_patient_123",
  }), /contract validation/);
  assert.throws(() => createOperationalTelemetryEvent({
    ...base, outcome: "SUCCESS_FOR_tenant_abc",
  }), /contract validation/);
});
test("UNAVAILABLE requires bounded dependency and failure dimensions", () => {
  const event = createOperationalTelemetryEvent({
    ...base,
    outcome: "UNAVAILABLE",
    dependency: "CLINICAL_AUDIT_SINK",
    failureCode: "TIMEOUT",
  });
  assert.equal(event.dependency, "CLINICAL_AUDIT_SINK");
  assert.equal(event.failureCode, "TIMEOUT");
  assert.throws(() => createOperationalTelemetryEvent({
    ...base, outcome: "UNAVAILABLE",
  }), /contract validation/);
  assert.throws(() => createOperationalTelemetryEvent({
    ...base,
    dependency: "CLINICAL_AUDIT_SINK",
    failureCode: "TIMEOUT",
  }), /contract validation/);
});
test("rejects free-form properties and high-cardinality identifiers at runtime", () => {
  for (const extra of [
    { tenantId: "tenant-1" },
    { subjectRef: "subject-1" },
    { requestId: "request-1" },
    { actor: { issuer: "https://idp.example", subject: "user-1" } },
    { label: "patient-123" },
  ]) {
    assert.throws(() => createOperationalTelemetryEvent({
      ...base, ...extra,
    }), /contract validation/);
  }
});
test("duration is an optional bounded integer, not arbitrary timing data", () => {
  for (const durationMs of [-1, 120001, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => createOperationalTelemetryEvent({
      ...base, durationMs,
    }), /contract validation/);
  }
  assert.equal(createOperationalTelemetryEvent({
    ...base, durationMs: 0,
  }).durationMs, 0);
  assert.equal(createOperationalTelemetryEvent({
    ...base, durationMs: 120000,
  }).durationMs, 120000);
});
test("rejects non-canonical timestamps and non-plain input objects", () => {
  assert.throws(() => createOperationalTelemetryEvent({
    ...base, occurredAt: "2026-12-29T15:00:00Z",
  }), /contract validation/);
  assert.throws(() => createOperationalTelemetryEvent(
    Object.assign(Object.create({ injected: true }), base),
  ), /contract validation/);
});
test("telemetry enqueue result is reported without changing the primary flow", () => {
  const event = createOperationalTelemetryEvent(base);
  assert.equal(tryEmitOperationalTelemetry({
    emit: () => "ACCEPTED",
  }, event), "ACCEPTED");
  assert.equal(tryEmitOperationalTelemetry({
    emit: () => "DROPPED",
  }, event), "DROPPED");
  assert.equal(tryEmitOperationalTelemetry({
    emit: () => { throw new Error("private exporter detail"); },
  }, event), "FAILED");
  assert.equal(tryEmitOperationalTelemetry({
    emit: () => "unexpected",
  }, event), "FAILED");
});
