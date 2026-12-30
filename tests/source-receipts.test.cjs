const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateSourceReceipt, validateImportEventTransition, nextImportLifecycleSnapshot, classifyImportEventReplay,
} = require("../.test-dist/lib/domain/integration/source-receipts.js");
const digest = "sha256:" + "a".repeat(64);
const receipt = (overrides = {}) => ({
  schemaVersion: "1.0", receiptId: "receipt-1", importId: "import-1", tenantId: "tenant-1",
  integrationRegistrationId: "registration-1", connectionAuthorizationId: "authorization-1",
  publisherRef: "publisher-1", integrationRef: "integration-1", connectorVersion: "1.2.0",
  artifactDigest: digest, sourceSystemRef: "source-system-1", sourceInstanceRef: "instance-1",
  sourceRecordRef: "opaque-record-1", sourceRecordVersion: "v7", payloadDigest: digest,
  payloadMediaType: "application/fhir+json", receivedAt: "2026-12-30T08:00:00.000Z",
  sourceCreatedAt: "2026-12-29T08:00:00.000Z",
  coverage: { retrievalMode: "INCREMENTAL", requestedWindowStart: "2026-12-01T00:00:00.000Z",
    requestedWindowEnd: "2026-12-30T08:00:00.000Z", observedWindowStart: "2026-12-01T00:00:00.000Z",
    observedWindowEnd: "2026-12-29T08:00:00.000Z", completeness: "PARTIAL", limitationCodes: ["SOURCE_PAGE_LIMIT"] },
  idempotencyKey: "receipt-key-1", receiptFingerprint: digest, ...overrides,
});
const event = (overrides = {}) => ({
  schemaVersion: "1.0", eventId: "event-1", tenantId: "tenant-1", importId: "import-1",
  receiptId: "receipt-1", sequence: 1, eventType: "RECEIPT_RECORDED",
  occurredAt: "2026-12-30T08:00:00.000Z", idempotencyKey: "event-key-1",
  previousEventId: null, eventFingerprint: digest, ...overrides,
});
test("validates a normalized receipt while retaining partial coverage", () => {
  assert.deepEqual(validateSourceReceipt(receipt()), []);
});
test("rejects missing authorization linkage, malformed digests and invalid coverage windows", () => {
  assert.ok(validateSourceReceipt(receipt({ connectionAuthorizationId: "" })).includes("IDENTITY_FIELD_REQUIRED"));
  assert.ok(validateSourceReceipt(receipt({ payloadDigest: "bad" })).includes("PAYLOAD_DIGEST_INVALID"));
  assert.ok(validateSourceReceipt(receipt({ coverage: { ...receipt().coverage,
    requestedWindowStart: "2026-12-31T00:00:00.000Z", requestedWindowEnd: "2026-12-01T00:00:00.000Z" } }))
    .includes("COVERAGE_WINDOW_INVALID"));
});
test("receipt contains opaque references and digests, not raw payload or resolved patient identity", () => {
  const r = receipt();
  assert.equal(Object.hasOwn(r, "payload"), false);
  assert.equal(Object.hasOwn(r, "patient"), false);
  assert.equal(Object.hasOwn(r, "subjectRef"), false);
});
test("requires first event to record the receipt and start a new chain", () => {
  assert.deepEqual(validateImportEventTransition(null, event()), []);
  assert.ok(validateImportEventTransition(null, event({ eventType: "IMPORT_COMMITTED" })).includes("EVENT_CHAIN_MISMATCH"));
});
test("enforces ordered, scope-bound lifecycle transitions", () => {
  const first = event();
  const snapshot = nextImportLifecycleSnapshot(null, first);
  assert.equal(snapshot.state, "RECEIVED");
  const passed = event({ eventId: "event-2", sequence: 2, eventType: "TRANSPORT_VALIDATION_PASSED",
    previousEventId: first.eventId, validationReportRef: "report-1", eventFingerprint: "sha256:" + "b".repeat(64) });
  assert.deepEqual(validateImportEventTransition(snapshot, passed), []);
  const validated = nextImportLifecycleSnapshot(snapshot, passed);
  const committed = event({ eventId: "event-3", sequence: 3, eventType: "IMPORT_COMMITTED",
    previousEventId: passed.eventId, eventFingerprint: "sha256:" + "c".repeat(64) });
  assert.equal(nextImportLifecycleSnapshot(validated, committed).state, "IMPORTED");
});
test("requires reason and validation report references for negative or validation events", () => {
  const snapshot = nextImportLifecycleSnapshot(null, event());
  assert.ok(validateImportEventTransition(snapshot, event({ eventType: "TRANSPORT_VALIDATION_FAILED",
    sequence: 2, previousEventId: "event-1" })).includes("VALIDATION_REPORT_REQUIRED"));
  assert.ok(validateImportEventTransition(snapshot, event({ eventType: "IDENTITY_QUARANTINED",
    sequence: 2, previousEventId: "event-1" })).includes("EVENT_REASON_REQUIRED"));
});
test("quarantine and rejection are terminal; failed imports cannot be committed", () => {
  const first = nextImportLifecycleSnapshot(null, event());
  const quarantined = nextImportLifecycleSnapshot(first, event({ eventId: "event-2", sequence: 2,
    eventType: "IDENTITY_QUARANTINED", previousEventId: "event-1", reasonCode: "IDENTITY_UNRESOLVED" }));
  assert.ok(validateImportEventTransition(quarantined, event({ eventId: "event-3", sequence: 3,
    eventType: "IMPORT_COMMITTED", previousEventId: "event-2" })).includes("EVENT_TRANSITION_INVALID"));
  const failed = nextImportLifecycleSnapshot(first, event({ eventId: "event-2", sequence: 2,
    eventType: "TRANSPORT_VALIDATION_FAILED", previousEventId: "event-1",
    reasonCode: "SCHEMA_INVALID", validationReportRef: "report-1" }));
  assert.ok(validateImportEventTransition(failed, event({ eventId: "event-3", sequence: 3,
    eventType: "IMPORT_COMMITTED", previousEventId: "event-2" })).includes("EVENT_TRANSITION_INVALID"));
});
test("rejects cross-tenant, cross-import, wrong sequence and broken predecessor", () => {
  const snapshot = nextImportLifecycleSnapshot(null, event());
  const invalid = validateImportEventTransition(snapshot, event({ eventId: "event-2", sequence: 4,
    tenantId: "other", previousEventId: "wrong", eventType: "IMPORT_REJECTED", reasonCode: "POLICY" }));
  assert.ok(invalid.includes("EVENT_SCOPE_MISMATCH"));
  assert.ok(invalid.includes("EVENT_CHAIN_MISMATCH"));
});
test("distinguishes identical replay from idempotency-key conflict", () => {
  const original = event();
  assert.equal(classifyImportEventReplay(null, original), "APPEND");
  assert.equal(classifyImportEventReplay(original, { ...original }), "IDEMPOTENT_REPLAY");
  assert.equal(classifyImportEventReplay(original, { ...original, eventFingerprint: "sha256:" + "d".repeat(64) }),
    "IDEMPOTENCY_CONFLICT");
});
