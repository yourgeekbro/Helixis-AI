import type { ClaimProofReadDenial } from "./claim-proof-read-service";
import type { StoredClaimProof } from "../../domain/clinical/postgres-claim-proof-read-repository";

export interface ClaimProofApiResponse {
  proofId: string;
  claimId: string;
  status: StoredClaimProof["status"];
  evaluatedAt: string;
  createdAt: string;
  claim: StoredClaimProof["claim"];
  proof: StoredClaimProof["proof"];
  evidenceAssertionIds: string[];
}

export type ClaimProofApiErrorCode = "INVALID_REQUEST" | "NOT_FOUND" | "INTERNAL_ERROR";
export interface ClaimProofApiError { error: { code: ClaimProofApiErrorCode; message: string } }
export interface HttpResult<T> { status: number; body: T }

/** Project only the authorized proof representation; never serialize tenant/subject selectors. */
export function toClaimProofApiResponse(record: StoredClaimProof): ClaimProofApiResponse {
  if (!record || !record.proofId?.trim() || !record.claimId?.trim() ||
      !["PROVEN", "CONFLICTED", "PARTIAL", "STALE", "UNPROVEN"].includes(record.status) ||
      !isCanonicalTimestamp(record.evaluatedAt) || !isCanonicalTimestamp(record.createdAt) ||
      !Array.isArray(record.evidenceAssertionIds) ||
      record.evidenceAssertionIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(record.evidenceAssertionIds).size !== record.evidenceAssertionIds.length ||
      !record.claim || record.claim.id !== record.claimId ||
      !record.proof || record.proof.claimId !== record.claimId || record.proof.status !== record.status ||
      !Array.isArray(record.proof.evidenceAssertionIds) ||
      record.proof.evidenceAssertionIds.length !== record.evidenceAssertionIds.length ||
      record.evidenceAssertionIds.some((id) => !record.proof.evidenceAssertionIds.includes(id))) {
    throw new Error("Claim-proof response failed boundary validation.");
  }
  return {
    proofId: record.proofId,
    claimId: record.claimId,
    status: record.status,
    evaluatedAt: record.evaluatedAt,
    createdAt: record.createdAt,
    claim: record.claim,
    proof: record.proof,
    evidenceAssertionIds: [...record.evidenceAssertionIds],
  };
}

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

/** Collapse authorization denials to the same public response to prevent enumeration. */
export function mapClaimProofReadDenial(reason: ClaimProofReadDenial): HttpResult<ClaimProofApiError> {
  if (reason === "INVALID_REQUEST" || reason === "CURSOR_INVALID") {
    return { status: 400, body: { error: { code: "INVALID_REQUEST", message: "The request is invalid." } } };
  }
  return { status: 404, body: { error: { code: "NOT_FOUND", message: "The requested resource was not found." } } };
}

/** Infrastructure failures must be logged internally and never serialized to clients. */
export function claimProofInternalError(): HttpResult<ClaimProofApiError> {
  return { status: 500, body: { error: { code: "INTERNAL_ERROR", message: "The request could not be completed." } } };
}

export type ClaimProofAuditAction = "READ_ONE" | "READ_LIST";
export type ClaimProofAuditOutcome = "SUCCESS" | "DENIED" | "FAILURE";
export type ClaimProofAuditReason =
  | "INVALID_REQUEST"
  | "IDENTITY_INVALID"
  | "MEMBERSHIP_DENIED"
  | "CAPABILITY_DENIED"
  | "SUBJECT_ACCESS_DENIED"
  | "CURSOR_INVALID"
  | "INTERNAL_ERROR";

export interface ClaimProofAuditEvent {
  schemaVersion: 1;
  eventType: "CLINICAL_CLAIM_PROOF_READ";
  occurredAt: string;
  requestId: string;
  actor: { issuer: string; subject: string };
  tenantId: string;
  action: ClaimProofAuditAction;
  outcome: ClaimProofAuditOutcome;
  reason?: ClaimProofAuditReason;
}

export type ClaimProofAuditEventInput = Omit<ClaimProofAuditEvent, "schemaVersion" | "eventType">;

/**
 * Build a metadata-only audit event. Do not add subjectRef, proofId, claim data,
 * evidence IDs, query strings, cursor tokens, or exception text to this schema.
 */
export function createClaimProofAuditEvent(input: ClaimProofAuditEventInput): ClaimProofAuditEvent {
  if (!isCanonicalTimestamp(input.occurredAt) ||
      !input.requestId?.trim() || input.requestId.length > 128 ||
      !input.actor?.issuer?.trim() || input.actor.issuer.length > 512 ||
      !input.actor?.subject?.trim() || input.actor.subject.length > 256 ||
      !input.tenantId?.trim() || input.tenantId.length > 128 ||
      !["READ_ONE", "READ_LIST"].includes(input.action) ||
      !["SUCCESS", "DENIED", "FAILURE"].includes(input.outcome) ||
      (input.outcome === "SUCCESS" && input.reason !== undefined) ||
      (input.outcome !== "SUCCESS" && input.reason === undefined)) {
    throw new Error("Claim-proof audit event failed contract validation.");
  }
  return Object.freeze({
    schemaVersion: 1,
    eventType: "CLINICAL_CLAIM_PROOF_READ",
    ...input,
    actor: Object.freeze({ ...input.actor }),
  });
}
