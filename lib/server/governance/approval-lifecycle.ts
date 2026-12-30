import { createHash } from "node:crypto";
import type {
  GovernanceSignaturePayload, GovernanceTrustKey, SignedGovernanceEnvelope,
} from "./governance-signature-verifier";
import { verifyGovernanceSignature } from "./governance-signature-verifier";

export type ApprovalLifecycleEventType = "REQUESTED" | "APPROVED" | "REVOKED" | "SUPERSEDED";
export type ApprovalLifecycleStatus = "NOT_REQUESTED" | "PENDING" | "APPROVED" | "REVOKED" | "EXPIRED" | "SUPERSEDED";

export interface ApprovalLifecyclePayload extends GovernanceSignaturePayload {
  eventId: string;
  registerId: string;
  registerVersion: number;
  role: string;
  sequence: number;
  eventType: ApprovalLifecycleEventType;
  actorRef: string;
  occurredAt: string;
  approvalExpiresAt: string | null;
  scope: string | null;
  reason: string | null;
  supersededByRegisterVersion: number | null;
}

export interface StoredApprovalLifecycleEvent {
  tenantId: string;
  payload: ApprovalLifecyclePayload;
  signature: SignedGovernanceEnvelope;
  verifiedKeyId: string;
  verifiedSignerRef: string;
  signatureVerifiedAt: string;
  idempotencyKey: string;
  requestFingerprint: string;
}

export interface ApprovalLifecycleRepository {
  list(input: { tenantId: string; registerId: string; registerVersion: number; role: string }): Promise<StoredApprovalLifecycleEvent[]>;
  append(event: StoredApprovalLifecycleEvent): Promise<"APPENDED" | "ALREADY_RECORDED">;
}

export interface ApprovalLifecycleState {
  status: ApprovalLifecycleStatus;
  approvalExpiresAt: string | null;
  sequence: number;
  lastEventId: string | null;
}

export type ApprovalLifecycleFailure =
  | "EVENT_INVALID" | "EVENT_SEQUENCE_INVALID" | "EVENT_TRANSITION_INVALID"
  | "APPROVAL_EXPIRY_INVALID" | "EVENT_REASON_REQUIRED" | "SUPERSESSION_VERSION_INVALID"
  | "SIGNATURE_INVALID" | "SIGNER_REFERENCE_MISMATCH";

export class ApprovalLifecycleError extends Error {
  constructor(readonly reason: ApprovalLifecycleFailure) {
    super(reason);
    this.name = "ApprovalLifecycleError";
  }
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

export function reduceApprovalLifecycle(
  events: readonly ApprovalLifecyclePayload[],
  now: Date = new Date(),
): ApprovalLifecycleState {
  let state: ApprovalLifecycleState = {
    status: "NOT_REQUESTED", approvalExpiresAt: null, sequence: 0, lastEventId: null,
  };
  let previousOccurredAt = 0;
  for (const event of events) {
    if (event.sequence !== state.sequence + 1) throw new ApprovalLifecycleError("EVENT_SEQUENCE_INVALID");
    if (!isTimestamp(event.occurredAt) || Date.parse(event.occurredAt) < previousOccurredAt) {
      throw new ApprovalLifecycleError("EVENT_INVALID");
    }
    previousOccurredAt = Date.parse(event.occurredAt);
    if (state.status === "APPROVED" && state.approvalExpiresAt &&
        Date.parse(event.occurredAt) >= Date.parse(state.approvalExpiresAt)) {
      state = { ...state, status: "EXPIRED" };
    }
    switch (event.eventType) {
      case "REQUESTED":
        if (!["NOT_REQUESTED", "REVOKED", "EXPIRED", "SUPERSEDED"].includes(state.status)) {
          throw new ApprovalLifecycleError("EVENT_TRANSITION_INVALID");
        }
        state = { status: "PENDING", approvalExpiresAt: null, sequence: event.sequence, lastEventId: event.eventId };
        break;
      case "APPROVED":
        if (state.status !== "PENDING" || !isTimestamp(event.approvalExpiresAt) ||
            Date.parse(event.approvalExpiresAt) <= Date.parse(event.occurredAt)) {
          throw new ApprovalLifecycleError("EVENT_TRANSITION_INVALID");
        }
        state = { status: Date.parse(event.approvalExpiresAt) <= now.getTime() ? "EXPIRED" : "APPROVED",
          approvalExpiresAt: event.approvalExpiresAt, sequence: event.sequence, lastEventId: event.eventId };
        break;
      case "REVOKED":
        if (state.status !== "APPROVED") throw new ApprovalLifecycleError("EVENT_TRANSITION_INVALID");
        state = { status: "REVOKED", approvalExpiresAt: state.approvalExpiresAt,
          sequence: event.sequence, lastEventId: event.eventId };
        break;
      case "SUPERSEDED":
        if (!["PENDING", "APPROVED"].includes(state.status)) {
          throw new ApprovalLifecycleError("EVENT_TRANSITION_INVALID");
        }
        state = { status: "SUPERSEDED", approvalExpiresAt: state.approvalExpiresAt,
          sequence: event.sequence, lastEventId: event.eventId };
        break;
      default:
        throw new ApprovalLifecycleError("EVENT_INVALID");
    }
  }
  if (state.status === "APPROVED" && state.approvalExpiresAt &&
      Date.parse(state.approvalExpiresAt) <= now.getTime()) {
    return { ...state, status: "EXPIRED" };
  }
  return state;
}

function requiredSignerRole(event: ApprovalLifecyclePayload): string {
  if (event.eventType === "REQUESTED") return "SERVICE_OWNER";
  if (event.eventType === "APPROVED") return event.role;
  return "INSTITUTIONAL_AUTHORITY";
}

/**
 * Verifies a signed lifecycle event, checks it against the current event stream,
 * then appends it. Concurrent writers are serialized by the repository's
 * unique (scope, sequence) constraint; a losing writer must reload and retry.
 */
export async function recordApprovalLifecycleEvent(input: {
  tenantId: string;
  payload: ApprovalLifecyclePayload;
  signature: SignedGovernanceEnvelope;
  trustKeys: readonly GovernanceTrustKey[];
  repository: ApprovalLifecycleRepository;
  idempotencyKey: string;
  now?: Date;
}): Promise<{ status: "APPENDED" | "ALREADY_RECORDED"; state: ApprovalLifecycleState }> {
  const now = input.now ?? new Date();
  const event = input.payload;
  if (!input.tenantId?.trim() || !input.idempotencyKey?.trim() ||
      !event.eventId?.trim() || !event.registerId?.trim() || !event.actorRef?.trim() ||
      !event.role?.trim() || !Number.isSafeInteger(event.registerVersion) || event.registerVersion < 1 ||
      !Number.isSafeInteger(event.sequence) || event.sequence < 1 ||
      !isTimestamp(event.occurredAt) || Date.parse(event.occurredAt) > now.getTime() ||
      !["REQUESTED", "APPROVED", "REVOKED", "SUPERSEDED"].includes(event.eventType)) {
    throw new ApprovalLifecycleError("EVENT_INVALID");
  }
  if (event.eventType === "APPROVED" &&
      (!isTimestamp(event.approvalExpiresAt) || Date.parse(event.approvalExpiresAt) <= now.getTime() ||
       typeof event.scope !== "string" || event.scope.trim().length === 0 || event.scope.length > 500)) {
    throw new ApprovalLifecycleError("APPROVAL_EXPIRY_INVALID");
  }
  if ((event.eventType === "REVOKED" || event.eventType === "SUPERSEDED") &&
      (typeof event.reason !== "string" || event.reason.trim().length < 8 || event.reason.length > 1000)) {
    throw new ApprovalLifecycleError("EVENT_REASON_REQUIRED");
  }
  if (event.eventType === "SUPERSEDED" &&
      (!Number.isSafeInteger(event.supersededByRegisterVersion) ||
       (event.supersededByRegisterVersion as number) <= event.registerVersion)) {
    throw new ApprovalLifecycleError("SUPERSESSION_VERSION_INVALID");
  }

  const verification = verifyGovernanceSignature(
    input.signature, input.trustKeys, "APPROVAL_LIFECYCLE_EVENT", event,
    now, requiredSignerRole(event),
  );
  if (!verification.valid || verification.signerRef !== event.actorRef) {
    throw new ApprovalLifecycleError(verification.valid ? "SIGNER_REFERENCE_MISMATCH" : "SIGNATURE_INVALID");
  }

  const history = await input.repository.list({
    tenantId: input.tenantId, registerId: event.registerId,
    registerVersion: event.registerVersion, role: event.role,
  });
  const canonical = JSON.stringify(event, Object.keys(event).sort());
  const fingerprint = createHash("sha256").update(canonical).digest("hex");
  const existing = history.find(item => item.idempotencyKey === input.idempotencyKey);
  if (existing) {
    if (existing.requestFingerprint !== fingerprint || existing.payload.eventId !== event.eventId) {
      throw new ApprovalLifecycleError("EVENT_INVALID");
    }
    return { status: "ALREADY_RECORDED", state: reduceApprovalLifecycle(history.map(item => item.payload), now) };
  }
  const state = reduceApprovalLifecycle(history.map(item => item.payload), now);
  if (event.sequence !== state.sequence + 1) throw new ApprovalLifecycleError("EVENT_SEQUENCE_INVALID");
  const nextState = reduceApprovalLifecycle([...history.map(item => item.payload), event], now);
  const stored: StoredApprovalLifecycleEvent = {
    tenantId: input.tenantId, payload: event, signature: input.signature,
    verifiedKeyId: verification.keyId, verifiedSignerRef: verification.signerRef,
    signatureVerifiedAt: now.toISOString(), idempotencyKey: input.idempotencyKey,
    requestFingerprint: fingerprint,
  };
  const status = await input.repository.append(stored);
  return { status, state: nextState };
}
