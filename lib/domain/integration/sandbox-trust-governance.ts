/**
 * P46: governance contracts for platform sandbox-runner trust administration.
 * Callers must supply contexts established by trusted server-side identity adapters.
 * This module does not authenticate operators or persist decisions.
 */
export type SandboxTrustAction = "REGISTER_KEY" | "REVOKE_KEY";
export type SandboxTrustDecision = "PENDING" | "APPROVED" | "REJECTED" | "EMERGENCY_APPROVED_REVIEW_REQUIRED";
export type SandboxTrustApprovalChoice = "APPROVE" | "REJECT";

export interface SandboxTrustManagementRequest {
  requestId: string;
  action: SandboxTrustAction;
  issuer: string;
  keyId: string;
  publicKeyFingerprint: string;
  reason: string;
  idempotencyKey: string;
  requestedAt: string;
  emergency: boolean;
}

export interface VerifiedPlatformTrustOperator {
  actorRef: string;
  issuer: string;
  subject: string;
  capabilities: string[];
  authenticationMethod: "PHISHING_RESISTANT_MFA";
  mfaAuthenticatedAt: string;
}

export interface SandboxTrustApproval {
  requestId: string;
  requestFingerprint: string;
  approver: VerifiedPlatformTrustOperator;
  choice: SandboxTrustApprovalChoice;
  reason: string;
  occurredAt: string;
}

export interface SandboxTrustGovernanceResult {
  decision: SandboxTrustDecision;
  issueCodes: string[];
  requestFingerprint: string;
  requiresIndependentApproval: boolean;
  requiresRetrospectiveReview: boolean;
}

const nonBlank = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const validTime = (v: unknown): v is string => nonBlank(v) && Number.isFinite(Date.parse(v));
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const MAX_MFA_AGE_MS = 10 * 60 * 1000;

export function sandboxTrustRequestFingerprint(request: SandboxTrustManagementRequest): string {
  // Stable, delimiter-safe canonical tuple; digesting/signing belongs to the trusted persistence adapter.
  return JSON.stringify([
    request.requestId, request.action, request.issuer, request.keyId,
    request.publicKeyFingerprint, request.reason, request.idempotencyKey,
    request.requestedAt, request.emergency,
  ]);
}

export function evaluateSandboxTrustGovernance(
  request: SandboxTrustManagementRequest,
  initiator: VerifiedPlatformTrustOperator,
  approvals: SandboxTrustApproval[],
  now: string,
): SandboxTrustGovernanceResult {
  const issues: string[] = [];
  if (!request || !["REGISTER_KEY", "REVOKE_KEY"].includes(request.action)) issues.push("REQUEST_INVALID");
  if (!nonBlank(request?.requestId) || !nonBlank(request?.issuer) || !nonBlank(request?.keyId)) issues.push("REQUEST_IDENTITY_INVALID");
  if (!nonBlank(request?.reason) || request.reason.length > 500) issues.push("REASON_INVALID");
  if (!nonBlank(request?.idempotencyKey) || request.idempotencyKey.length > 128) issues.push("IDEMPOTENCY_KEY_INVALID");
  if (!digestPattern.test(request?.publicKeyFingerprint ?? "")) issues.push("KEY_FINGERPRINT_INVALID");
  if (!validTime(request?.requestedAt) || !validTime(now) || (validTime(request?.requestedAt) && validTime(now) && Date.parse(request.requestedAt) > Date.parse(now))) issues.push("REQUEST_TIME_INVALID");
  if (typeof request?.emergency !== "boolean" || (request.emergency && request.action !== "REVOKE_KEY")) issues.push("EMERGENCY_MODE_INVALID");

  const initiatorCapability = request?.action === "REGISTER_KEY" ? "SANDBOX_TRUST_REGISTER" : "SANDBOX_TRUST_REVOKE";
  const validOperator = (operator: VerifiedPlatformTrustOperator): boolean =>
    !!operator && nonBlank(operator.actorRef) && nonBlank(operator.issuer) && nonBlank(operator.subject) &&
    operator.authenticationMethod === "PHISHING_RESISTANT_MFA" && validTime(operator.mfaAuthenticatedAt) &&
    validTime(now) && Date.parse(operator.mfaAuthenticatedAt) <= Date.parse(now) &&
    Date.parse(now) - Date.parse(operator.mfaAuthenticatedAt) <= MAX_MFA_AGE_MS &&
    Array.isArray(operator.capabilities);

  if (!validOperator(initiator)) issues.push("INITIATOR_CONTEXT_INVALID");
  else if (!initiator.capabilities.includes(request.emergency ? "SANDBOX_TRUST_EMERGENCY_REVOKE" : initiatorCapability)) issues.push("INITIATOR_CAPABILITY_DENIED");

  const fingerprint = sandboxTrustRequestFingerprint(request);
  if (!Array.isArray(approvals)) issues.push("APPROVALS_INVALID");
  const accepted: SandboxTrustApproval[] = [];
  const seenActors = new Set<string>();
  for (const approval of Array.isArray(approvals) ? approvals : []) {
    if (!approval || approval.requestId !== request.requestId || approval.requestFingerprint !== fingerprint) {
      issues.push("APPROVAL_REQUEST_BINDING_MISMATCH"); continue;
    }
    if (!validOperator(approval.approver) || !approval.approver.capabilities.includes("SANDBOX_TRUST_APPROVE")) {
      issues.push("APPROVER_CONTEXT_INVALID"); continue;
    }
    if (approval.approver.actorRef === initiator?.actorRef || seenActors.has(approval.approver.actorRef)) {
      issues.push("INDEPENDENT_APPROVER_REQUIRED"); continue;
    }
    if (!["APPROVE", "REJECT"].includes(approval.choice) || !nonBlank(approval.reason) || approval.reason.length > 500 ||
        !validTime(approval.occurredAt) || Date.parse(approval.occurredAt) > Date.parse(now) ||
        Date.parse(approval.occurredAt) < Date.parse(request.requestedAt)) {
      issues.push("APPROVAL_INVALID"); continue;
    }
    seenActors.add(approval.approver.actorRef);
    accepted.push(approval);
  }

  const base = { issueCodes: [...new Set(issues)], requestFingerprint: fingerprint,
    requiresIndependentApproval: !request.emergency, requiresRetrospectiveReview: request.emergency };
  if (issues.length) return { ...base, decision: "REJECTED" };
  if (request.emergency) {
    return { ...base, decision: "EMERGENCY_APPROVED_REVIEW_REQUIRED" };
  }
  if (accepted.some((a) => a.choice === "REJECT")) return { ...base, decision: "REJECTED" };
  if (accepted.filter((a) => a.choice === "APPROVE").length === 0) return { ...base, decision: "PENDING" };
  return { ...base, decision: "APPROVED" };
}

/** Metadata-only event shape; durable append/acknowledgement is a separate adapter responsibility. */
export interface SandboxTrustGovernanceAuditEvent {
  schemaVersion: 1;
  eventType: "SANDBOX_TRUST_CHANGE_REQUESTED" | "SANDBOX_TRUST_CHANGE_APPROVED" |
    "SANDBOX_TRUST_CHANGE_REJECTED" | "SANDBOX_TRUST_EMERGENCY_REVOCATION" |
    "SANDBOX_TRUST_EMERGENCY_REVIEW_COMPLETED";
  requestId: string;
  occurredAt: string;
  actorRef: string;
  action: SandboxTrustAction;
  outcome: "PENDING" | "APPROVED" | "REJECTED" | "EMERGENCY";
  reasonCode: "ROUTINE_CHANGE" | "POLICY_REJECTION" | "EMERGENCY_RESPONSE" | "RETROSPECTIVE_REVIEW";
}

export function validateSandboxTrustGovernanceAuditEvent(input: unknown): string[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return ["AUDIT_EVENT_INVALID"];
  const e = input as Partial<SandboxTrustGovernanceAuditEvent>;
  const allowed = ["schemaVersion","eventType","requestId","occurredAt","actorRef","action","outcome","reasonCode"];
  const issues: string[] = [];
  if (Object.keys(input).some((k) => !allowed.includes(k)) || Object.keys(input).length !== allowed.length) issues.push("AUDIT_FIELDS_INVALID");
  if (e.schemaVersion !== 1 || !["SANDBOX_TRUST_CHANGE_REQUESTED","SANDBOX_TRUST_CHANGE_APPROVED","SANDBOX_TRUST_CHANGE_REJECTED","SANDBOX_TRUST_EMERGENCY_REVOCATION","SANDBOX_TRUST_EMERGENCY_REVIEW_COMPLETED"].includes(e.eventType ?? "")) issues.push("AUDIT_EVENT_TYPE_INVALID");
  if (!nonBlank(e.requestId) || !nonBlank(e.actorRef) || !validTime(e.occurredAt)) issues.push("AUDIT_IDENTITY_OR_TIME_INVALID");
  if (!["REGISTER_KEY","REVOKE_KEY"].includes(e.action ?? "") || !["PENDING","APPROVED","REJECTED","EMERGENCY"].includes(e.outcome ?? "")) issues.push("AUDIT_ACTION_OR_OUTCOME_INVALID");
  if (!["ROUTINE_CHANGE","POLICY_REJECTION","EMERGENCY_RESPONSE","RETROSPECTIVE_REVIEW"].includes(e.reasonCode ?? "")) issues.push("AUDIT_REASON_INVALID");
  return [...new Set(issues)];
}
