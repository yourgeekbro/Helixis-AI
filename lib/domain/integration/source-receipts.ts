/**
 * Normalized source receipts and append-only import-event contracts.
 * These records describe transport/ingestion provenance only, not clinical trust.
 */
export type ImportRetrievalMode = "FULL" | "INCREMENTAL" | "WEBHOOK";
export type ImportEventType = "RECEIPT_RECORDED" | "TRANSPORT_VALIDATION_PASSED" |
  "TRANSPORT_VALIDATION_FAILED" | "IDENTITY_QUARANTINED" | "IMPORT_COMMITTED" | "IMPORT_REJECTED";
export type ImportLifecycleState = "RECEIVED" | "TRANSPORT_VALIDATED" | "TRANSPORT_REJECTED" |
  "IDENTITY_QUARANTINED" | "IMPORTED" | "REJECTED";
export interface SourceReceiptCoverage {
  retrievalMode: ImportRetrievalMode;
  requestedWindowStart?: string;
  requestedWindowEnd?: string;
  observedWindowStart?: string;
  observedWindowEnd?: string;
  completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
  limitationCodes: string[];
}
export interface NormalizedSourceReceipt {
  schemaVersion: "1.0"; receiptId: string; importId: string; tenantId: string;
  integrationRegistrationId: string; connectionAuthorizationId: string;
  publisherRef: string; integrationRef: string; connectorVersion: string; artifactDigest: string;
  sourceSystemRef: string; sourceInstanceRef: string; sourceRecordRef: string; sourceRecordVersion: string;
  payloadDigest: string; payloadMediaType: string; receivedAt: string;
  sourceCreatedAt?: string; sourceUpdatedAt?: string; coverage: SourceReceiptCoverage;
  idempotencyKey: string; receiptFingerprint: string;
}
export interface ImportEvent {
  schemaVersion: "1.0"; eventId: string; tenantId: string; importId: string; receiptId: string;
  sequence: number; eventType: ImportEventType; occurredAt: string; idempotencyKey: string;
  previousEventId: string | null; reasonCode?: string; validationReportRef?: string; eventFingerprint: string;
}
export interface ImportLifecycleSnapshot {
  tenantId: string; importId: string; receiptId: string;
  state: ImportLifecycleState; version: number; lastEventId: string;
}
export type SourceReceiptIssue = "RECEIPT_INVALID" | "IDENTITY_FIELD_REQUIRED" | "ARTIFACT_DIGEST_INVALID" |
  "PAYLOAD_DIGEST_INVALID" | "RECEIPT_FINGERPRINT_INVALID" | "TIMESTAMP_INVALID" |
  "COVERAGE_INVALID" | "COVERAGE_WINDOW_INVALID" | "IDEMPOTENCY_KEY_INVALID";
export type ImportEventIssue = "EVENT_INVALID" | "EVENT_FINGERPRINT_INVALID" | "EVENT_SEQUENCE_INVALID" |
  "EVENT_CHAIN_MISMATCH" | "EVENT_SCOPE_MISMATCH" | "EVENT_TRANSITION_INVALID" |
  "EVENT_REASON_REQUIRED" | "VALIDATION_REPORT_REQUIRED";
export type ImportReplayDisposition = "APPEND" | "IDEMPOTENT_REPLAY" | "IDEMPOTENCY_CONFLICT";

const nonBlank = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const digest = (v: unknown): v is string => typeof v === "string" && /^sha256:[a-f0-9]{64}$/.test(v);
const timestamp = (v: unknown): v is string => typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === new Date(Date.parse(v)).toISOString();
const uniqueNonBlank = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(nonBlank) && new Set(v).size === v.length;
const orderedWindow = (start?: string, end?: string): boolean =>
  (start === undefined || timestamp(start)) && (end === undefined || timestamp(end)) &&
  (start === undefined || end === undefined || Date.parse(start) <= Date.parse(end));

export function validateSourceReceipt(input: unknown): SourceReceiptIssue[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return ["RECEIPT_INVALID"];
  const r = input as Partial<NormalizedSourceReceipt>;
  const issues: SourceReceiptIssue[] = [];
  if (r.schemaVersion !== "1.0" || !nonBlank(r.receiptId) || !nonBlank(r.importId) ||
      !nonBlank(r.tenantId) || !nonBlank(r.integrationRegistrationId) ||
      !nonBlank(r.connectionAuthorizationId) || !nonBlank(r.publisherRef) ||
      !nonBlank(r.integrationRef) || !nonBlank(r.connectorVersion) ||
      !nonBlank(r.sourceSystemRef) || !nonBlank(r.sourceInstanceRef) ||
      !nonBlank(r.sourceRecordRef) || !nonBlank(r.sourceRecordVersion) ||
      !nonBlank(r.payloadMediaType) || !timestamp(r.receivedAt)) issues.push("IDENTITY_FIELD_REQUIRED");
  if (!digest(r.artifactDigest)) issues.push("ARTIFACT_DIGEST_INVALID");
  if (!digest(r.payloadDigest)) issues.push("PAYLOAD_DIGEST_INVALID");
  if (!digest(r.receiptFingerprint)) issues.push("RECEIPT_FINGERPRINT_INVALID");
  if (!nonBlank(r.idempotencyKey) || r.idempotencyKey.length > 200) issues.push("IDEMPOTENCY_KEY_INVALID");
  if ((r.sourceCreatedAt !== undefined && !timestamp(r.sourceCreatedAt)) ||
      (r.sourceUpdatedAt !== undefined && !timestamp(r.sourceUpdatedAt))) issues.push("TIMESTAMP_INVALID");
  const c = r.coverage;
  if (!c || !["FULL", "INCREMENTAL", "WEBHOOK"].includes(c.retrievalMode) ||
      !["COMPLETE", "PARTIAL", "UNKNOWN"].includes(c.completeness) ||
      !uniqueNonBlank(c.limitationCodes)) issues.push("COVERAGE_INVALID");
  else if (!orderedWindow(c.requestedWindowStart, c.requestedWindowEnd) ||
      !orderedWindow(c.observedWindowStart, c.observedWindowEnd)) issues.push("COVERAGE_WINDOW_INVALID");
  return [...new Set(issues)];
}

export function validateImportEventTransition(
  current: ImportLifecycleSnapshot | null, event: ImportEvent,
): ImportEventIssue[] {
  const issues: ImportEventIssue[] = [];
  if (!event || event.schemaVersion !== "1.0" || !nonBlank(event.eventId) ||
      !nonBlank(event.tenantId) || !nonBlank(event.importId) || !nonBlank(event.receiptId) ||
      !timestamp(event.occurredAt) || !nonBlank(event.idempotencyKey) ||
      !["RECEIPT_RECORDED", "TRANSPORT_VALIDATION_PASSED", "TRANSPORT_VALIDATION_FAILED",
        "IDENTITY_QUARANTINED", "IMPORT_COMMITTED", "IMPORT_REJECTED"].includes(event.eventType)) {
    issues.push("EVENT_INVALID"); return issues;
  }
  if (!digest(event.eventFingerprint)) issues.push("EVENT_FINGERPRINT_INVALID");
  if (!Number.isInteger(event.sequence) || event.sequence < 1) issues.push("EVENT_SEQUENCE_INVALID");
  if (!current) {
    if (event.eventType !== "RECEIPT_RECORDED" || event.sequence !== 1 || event.previousEventId !== null)
      issues.push("EVENT_CHAIN_MISMATCH");
  } else {
    if (event.tenantId !== current.tenantId || event.importId !== current.importId ||
        event.receiptId !== current.receiptId) issues.push("EVENT_SCOPE_MISMATCH");
    if (event.sequence !== current.version + 1 || event.previousEventId !== current.lastEventId)
      issues.push("EVENT_CHAIN_MISMATCH");
    const allowed: Record<ImportLifecycleState, ImportEventType[]> = {
      RECEIVED: ["TRANSPORT_VALIDATION_PASSED", "TRANSPORT_VALIDATION_FAILED", "IDENTITY_QUARANTINED", "IMPORT_REJECTED"],
      TRANSPORT_VALIDATED: ["IDENTITY_QUARANTINED", "IMPORT_COMMITTED", "IMPORT_REJECTED"],
      TRANSPORT_REJECTED: [], IDENTITY_QUARANTINED: [], IMPORTED: [], REJECTED: [],
    };
    if (!allowed[current.state]?.includes(event.eventType)) issues.push("EVENT_TRANSITION_INVALID");
  }
  if (["TRANSPORT_VALIDATION_FAILED", "IDENTITY_QUARANTINED", "IMPORT_REJECTED"].includes(event.eventType) &&
      !nonBlank(event.reasonCode)) issues.push("EVENT_REASON_REQUIRED");
  if (["TRANSPORT_VALIDATION_PASSED", "TRANSPORT_VALIDATION_FAILED"].includes(event.eventType) &&
      !nonBlank(event.validationReportRef)) issues.push("VALIDATION_REPORT_REQUIRED");
  return [...new Set(issues)];
}
export function nextImportLifecycleSnapshot(
  current: ImportLifecycleSnapshot | null, event: ImportEvent,
): ImportLifecycleSnapshot {
  const issues = validateImportEventTransition(current, event);
  if (issues.length) throw new Error("INVALID_IMPORT_EVENT:" + issues.join(","));
  const states: Record<ImportEventType, ImportLifecycleState> = {
    RECEIPT_RECORDED: "RECEIVED", TRANSPORT_VALIDATION_PASSED: "TRANSPORT_VALIDATED",
    TRANSPORT_VALIDATION_FAILED: "TRANSPORT_REJECTED", IDENTITY_QUARANTINED: "IDENTITY_QUARANTINED",
    IMPORT_COMMITTED: "IMPORTED", IMPORT_REJECTED: "REJECTED",
  };
  return Object.freeze({ tenantId: event.tenantId, importId: event.importId, receiptId: event.receiptId,
    state: states[event.eventType], version: event.sequence, lastEventId: event.eventId });
}
/** The caller supplies a SHA-256 fingerprint over a canonical, versioned event envelope. */
export function classifyImportEventReplay(existing: ImportEvent | null, proposed: ImportEvent): ImportReplayDisposition {
  if (!existing) return "APPEND";
  return existing.tenantId === proposed.tenantId && existing.importId === proposed.importId &&
    existing.eventFingerprint === proposed.eventFingerprint ? "IDEMPOTENT_REPLAY" : "IDEMPOTENCY_CONFLICT";
}
export interface SourceReceiptRepository {
  /** Atomically append once per (tenantId, integrationRegistrationId, idempotencyKey). */
  appendReceipt(receipt: NormalizedSourceReceipt): Promise<"APPENDED" | "ALREADY_RECORDED">;
  getReceipt(tenantId: string, receiptId: string): Promise<NormalizedSourceReceipt | null>;
}
export interface ImportEventRepository {
  /** Atomically append once per (tenantId, importId, idempotencyKey), with version compare-and-swap. */
  appendEvent(event: ImportEvent, expectedVersion: number): Promise<"APPENDED" | "ALREADY_RECORDED">;
  listEvents(tenantId: string, importId: string): Promise<ImportEvent[]>;
}
