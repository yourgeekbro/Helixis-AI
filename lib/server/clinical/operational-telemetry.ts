/**
 * Privacy-minimized operational telemetry contract.
 *
 * This is diagnostic instrumentation only. It is not an authorization,
 * clinical-audit, or safety control and must never carry clinical or identity
 * selectors. A sink is expected to perform only a bounded, non-blocking
 * enqueue; an exporter may drain that queue outside the request path.
 */
export type OperationalTelemetryOperation =
  | "CLAIM_PROOF_READ_ONE"
  | "CLAIM_PROOF_READ_LIST"
  | "PRE_MEMBERSHIP_REJECTION";
export type OperationalTelemetryOutcome =
  | "SUCCESS"
  | "DENIED"
  | "INVALID_REQUEST"
  | "UNAVAILABLE";
export type OperationalTelemetryDependency =
  | "IDENTITY_RESOLVER"
  | "TENANT_AUTHORIZATION"
  | "SUBJECT_AUTHORIZATION"
  | "CLAIM_PROOF_REPOSITORY"
  | "CLINICAL_AUDIT_SINK"
  | "PRE_MEMBERSHIP_AUDIT_SINK";
export type OperationalTelemetryFailureCode =
  | "TIMEOUT"
  | "UNAVAILABLE"
  | "CONNECTION_FAILURE"
  | "INVALID_RESPONSE"
  | "UNKNOWN";
export interface OperationalTelemetryEvent {
  schemaVersion: 1;
  eventType: "HELIXIS_OPERATIONAL_TELEMETRY";
  occurredAt: string;
  operation: OperationalTelemetryOperation;
  outcome: OperationalTelemetryOutcome;
  /** Optional bounded duration; never a raw start/end timestamp pair. */
  durationMs?: number;
  /** Present only for UNAVAILABLE outcomes. */
  dependency?: OperationalTelemetryDependency;
  /** Present only for UNAVAILABLE outcomes. */
  failureCode?: OperationalTelemetryFailureCode;
}
export type OperationalTelemetryEventInput = Omit<
  OperationalTelemetryEvent,
  "schemaVersion" | "eventType"
>;
export type OperationalTelemetryEnqueueResult = "ACCEPTED" | "DROPPED";
export type OperationalTelemetryAttemptResult =
  | OperationalTelemetryEnqueueResult
  | "FAILED";
/**
 * The sink must be local and non-blocking. ACCEPTED means only that a bounded
 * queue accepted the event, not that any external service durably stored it.
 * A full queue should return DROPPED rather than block a clinical request.
 */
export interface OperationalTelemetrySink {
  emit(event: OperationalTelemetryEvent): OperationalTelemetryEnqueueResult;
}
const OPERATIONS: readonly OperationalTelemetryOperation[] = [
  "CLAIM_PROOF_READ_ONE",
  "CLAIM_PROOF_READ_LIST",
  "PRE_MEMBERSHIP_REJECTION",
];
const OUTCOMES: readonly OperationalTelemetryOutcome[] = [
  "SUCCESS",
  "DENIED",
  "INVALID_REQUEST",
  "UNAVAILABLE",
];
const DEPENDENCIES: readonly OperationalTelemetryDependency[] = [
  "IDENTITY_RESOLVER",
  "TENANT_AUTHORIZATION",
  "SUBJECT_AUTHORIZATION",
  "CLAIM_PROOF_REPOSITORY",
  "CLINICAL_AUDIT_SINK",
  "PRE_MEMBERSHIP_AUDIT_SINK",
];
const FAILURE_CODES: readonly OperationalTelemetryFailureCode[] = [
  "TIMEOUT",
  "UNAVAILABLE",
  "CONNECTION_FAILURE",
  "INVALID_RESPONSE",
  "UNKNOWN",
];
const INPUT_KEYS = new Set([
  "occurredAt",
  "operation",
  "outcome",
  "durationMs",
  "dependency",
  "failureCode",
]);
function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}
/** Creates an immutable event from a strict allow-list of bounded dimensions. */
export function createOperationalTelemetryEvent(
  input: OperationalTelemetryEventInput,
): OperationalTelemetryEvent {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null) ||
    Reflect.ownKeys(input).some(
      (key) => typeof key !== "string" || !INPUT_KEYS.has(key),
    ) ||
    !isCanonicalTimestamp(input.occurredAt) ||
    !OPERATIONS.includes(input.operation) ||
    !OUTCOMES.includes(input.outcome)
  ) {
    throw new Error("Operational telemetry event failed contract validation.");
  }
  const hasDuration = Object.prototype.hasOwnProperty.call(input, "durationMs");
  const hasDependency = Object.prototype.hasOwnProperty.call(input, "dependency");
  const hasFailureCode = Object.prototype.hasOwnProperty.call(input, "failureCode");
  if (
    (hasDuration &&
      (!Number.isSafeInteger(input.durationMs) ||
        input.durationMs! < 0 ||
        input.durationMs! > 120_000)) ||
    (input.outcome === "UNAVAILABLE" &&
      (!hasDependency ||
        !hasFailureCode ||
        !DEPENDENCIES.includes(input.dependency!) ||
        !FAILURE_CODES.includes(input.failureCode!))) ||
    (input.outcome !== "UNAVAILABLE" &&
      (hasDependency || hasFailureCode))
  ) {
    throw new Error("Operational telemetry event failed contract validation.");
  }
  return Object.freeze({
    schemaVersion: 1,
    eventType: "HELIXIS_OPERATIONAL_TELEMETRY",
    occurredAt: input.occurredAt,
    operation: input.operation,
    outcome: input.outcome,
    ...(hasDuration ? { durationMs: input.durationMs } : {}),
    ...(hasDependency ? { dependency: input.dependency } : {}),
    ...(hasFailureCode ? { failureCode: input.failureCode } : {}),
  });
}
/**
 * Isolates diagnostic telemetry from the primary request outcome. Never throws
 * or exposes an adapter exception; callers may count this bounded result in a
 * separate process-level health mechanism if one is institutionally approved.
 */
export function tryEmitOperationalTelemetry(
  sink: OperationalTelemetrySink,
  event: OperationalTelemetryEvent,
): OperationalTelemetryAttemptResult {
  try {
    const result = sink.emit(event);
    return result === "ACCEPTED" || result === "DROPPED" ? result : "FAILED";
  } catch {
    return "FAILED";
  }
}
