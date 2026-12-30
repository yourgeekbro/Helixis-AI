/**
 * Institution-neutral contract for security events that occur before a trusted
 * tenant membership has been established. This is deliberately separate from
 * tenant-scoped clinical access auditing.
 */
export type PreMembershipSecurityAuditReason =
  | "IDENTITY_UNAVAILABLE"
  | "IDENTITY_REJECTED"
  | "TENANT_MEMBERSHIP_NOT_ESTABLISHED";

export interface PreMembershipSecurityAuditEvent {
  schemaVersion: 1;
  eventType: "PRE_MEMBERSHIP_CLINICAL_ACCESS_REJECTED";
  occurredAt: string;
  requestId: string;
  action: "CLAIM_PROOF_READ";
  outcome: "REJECTED";
  reason: PreMembershipSecurityAuditReason;
  /** Present only when the identity adapter has independently verified it. */
  verifiedActor?: { issuer: string; subject: string };
}

export type PreMembershipSecurityAuditEventInput = Omit<
  PreMembershipSecurityAuditEvent,
  "schemaVersion" | "eventType"
>;

export interface PreMembershipSecurityAuditSink {
  /**
   * Resolve only after the event is durably acknowledged by the institution's
   * approved security-audit service. Rejection must be observable by caller.
   */
  append(event: PreMembershipSecurityAuditEvent): Promise<"APPENDED" | "ALREADY_RECORDED">;
}

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

/**
 * Creates a strict, minimized event. Never accept tenant IDs, subject refs,
 * proof IDs, query strings, cursor tokens, clinical payloads, or exception text.
 */
export function createPreMembershipSecurityAuditEvent(
  input: PreMembershipSecurityAuditEventInput,
): PreMembershipSecurityAuditEvent {
  const actor = input.verifiedActor;
  if (
    !isCanonicalTimestamp(input.occurredAt) ||
    !input.requestId?.trim() ||
    input.requestId.length > 128 ||
    input.action !== "CLAIM_PROOF_READ" ||
    input.outcome !== "REJECTED" ||
    ![
      "IDENTITY_UNAVAILABLE",
      "IDENTITY_REJECTED",
      "TENANT_MEMBERSHIP_NOT_ESTABLISHED",
    ].includes(input.reason) ||
    (actor !== undefined && (
      !actor.issuer?.trim() || actor.issuer.length > 512 ||
      !actor.subject?.trim() || actor.subject.length > 256
    ))
  ) {
    throw new Error("Pre-membership security audit event failed contract validation.");
  }

  return Object.freeze({
    schemaVersion: 1,
    eventType: "PRE_MEMBERSHIP_CLINICAL_ACCESS_REJECTED",
    occurredAt: input.occurredAt,
    requestId: input.requestId,
    action: input.action,
    outcome: input.outcome,
    reason: input.reason,
    ...(actor ? { verifiedActor: Object.freeze({ issuer: actor.issuer, subject: actor.subject }) } : {}),
  });
}
