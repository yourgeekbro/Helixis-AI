import { createHash } from "node:crypto";
import { validateReadinessRegister } from "./readiness-register-validator";
import type { GovernanceTrustKey, SignedGovernanceEnvelope } from "./governance-signature-verifier";
import type {
  ApprovalLifecyclePayload, ApprovalLifecycleRepository, ApprovalLifecycleState,
} from "./approval-lifecycle";
import { recordApprovalLifecycleEvent, reduceApprovalLifecycle } from "./approval-lifecycle";
import type {
  GovernanceAuditRepository,
} from "./governance-audit-ledger";
import type {
  AppendGovernanceRegisterVersionInput, GovernanceRegisterAppendResult,
  StoredGovernanceRegisterVersion,
} from "../../domain/governance/postgres-governance-register-repository";

export type GovernanceWorkflowCapability =
  | "GOVERNANCE_REGISTER_WRITE"
  | "GOVERNANCE_APPROVAL_WRITE"
  | "GOVERNANCE_REVIEW_EXECUTE";

export interface GovernanceWorkflowActor {
  tenantId: string;
  actorIssuer: string;
  actorSubject: string;
  actorRef: string;
  requestId: string;
}
export interface GovernanceWorkflowAuthorizer {
  authorize(input: { registerId: string; capability: GovernanceWorkflowCapability }): Promise<GovernanceWorkflowActor | null>;
}
export interface GovernanceRegisterStore {
  append(input: AppendGovernanceRegisterVersionInput): Promise<GovernanceRegisterAppendResult>;
  get(input: { tenantId: string; registerId: string; version: number }): Promise<StoredGovernanceRegisterVersion | null>;
}
export interface GovernanceApprovalEventStore extends ApprovalLifecycleRepository {}
export interface GovernanceAuditStore extends GovernanceAuditRepository {}

export interface InstitutionalGovernanceWorkflowDependencies {
  authorizer: GovernanceWorkflowAuthorizer;
  registers: GovernanceRegisterStore;
  approvalEvents: GovernanceApprovalEventStore;
  audit: GovernanceAuditStore;
  trustKeys(): Promise<readonly GovernanceTrustKey[]>;
  validateSnapshot(snapshot: unknown): boolean;
}

export class GovernanceWorkflowError extends Error {
  constructor(readonly code: "FORBIDDEN" | "REGISTER_INVALID" | "REGISTER_NOT_FOUND" |
    "APPROVAL_ACTOR_MISMATCH" | "AUDIT_UNAVAILABLE") {
    super(code);
    this.name = "GovernanceWorkflowError";
  }
}

const APPROVAL_ROLES = [
  "SERVICE_OWNER", "SECURITY", "PRIVACY", "CLINICAL_GOVERNANCE",
  "INFRASTRUCTURE", "INSTITUTIONAL_AUTHORITY",
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function lifecycleApproval(
  events: Awaited<ReturnType<GovernanceApprovalEventStore["list"]>>,
  state: ApprovalLifecycleState,
): Record<string, unknown> {
  const lastApproval = [...events].reverse().find(item => item.payload.eventType === "APPROVED");
  const status = state.status === "APPROVED" ? "APPROVED" :
    state.status === "EXPIRED" || state.status === "SUPERSEDED" ? "EXPIRED" :
    state.status === "REVOKED" ? "REJECTED" :
    state.status === "PENDING" ? "PENDING" : "NOT_REQUESTED";
  return {
    role: events[0]?.payload.role ?? "",
    status,
    approverRef: status === "APPROVED" || status === "EXPIRED" || status === "REJECTED"
      ? lastApproval?.payload.actorRef ?? null : null,
    approvedAt: status === "APPROVED" || status === "EXPIRED" || status === "REJECTED"
      ? lastApproval?.payload.occurredAt ?? null : null,
    scope: status === "APPROVED" || status === "EXPIRED" || status === "REJECTED"
      ? lastApproval?.payload.scope ?? "" : "",
    approvalExpiresAt: status === "APPROVED" || status === "EXPIRED" || status === "REJECTED"
      ? lastApproval?.payload.approvalExpiresAt ?? null : null,
  };
}

export class InstitutionalGovernanceReviewWorkflow {
  constructor(private readonly dependencies: InstitutionalGovernanceWorkflowDependencies) {}

  async publishRegisterVersion(input: {
    registerId: string; version: number; previousVersion: number | null;
    idempotencyKey: string; snapshot: unknown;
  }): Promise<GovernanceRegisterAppendResult> {
    const actor = await this.authorize(input.registerId, "GOVERNANCE_REGISTER_WRITE");
    const snapshot = asRecord(input.snapshot);
    if (!snapshot || snapshot.registerId !== input.registerId ||
        !this.dependencies.validateSnapshot(input.snapshot) ||
        !Array.isArray(snapshot.approvals) ||
        snapshot.approvals.some(item => !asRecord(item) || item.status !== "NOT_REQUESTED")) {
      throw new GovernanceWorkflowError("REGISTER_INVALID");
    }
    const readiness = validateReadinessRegister(input.snapshot);
    if (!readiness.consistent || readiness.computedDecision !== snapshot.decision) {
      throw new GovernanceWorkflowError("REGISTER_INVALID");
    }
    const result = await this.dependencies.registers.append({
      tenantId: actor.tenantId, registerId: input.registerId, version: input.version,
      previousVersion: input.previousVersion, idempotencyKey: input.idempotencyKey,
      actor: { issuer: actor.actorIssuer, subject: actor.actorSubject }, snapshot: input.snapshot,
    });
    await this.appendAudit(actor, input.registerId, input.version, input.idempotencyKey,
      "REGISTER_VERSION_APPENDED", "PUBLISH_REGISTER_VERSION", "SUCCESS", null, result.record.createdAt);
    return result;
  }

  async recordApproval(input: {
    payload: ApprovalLifecyclePayload;
    signature: SignedGovernanceEnvelope;
    idempotencyKey: string;
    now?: Date;
  }): Promise<{ status: "APPENDED" | "ALREADY_RECORDED"; state: ApprovalLifecycleState }> {
    const actor = await this.authorize(input.payload.registerId, "GOVERNANCE_APPROVAL_WRITE");
    if (actor.actorRef !== input.payload.actorRef) throw new GovernanceWorkflowError("APPROVAL_ACTOR_MISMATCH");
    const register = await this.dependencies.registers.get({
      tenantId: actor.tenantId, registerId: input.payload.registerId,
      version: input.payload.registerVersion,
    });
    if (!register) throw new GovernanceWorkflowError("REGISTER_NOT_FOUND");
    const trustKeys = await this.dependencies.trustKeys();
    const result = await recordApprovalLifecycleEvent({
      tenantId: actor.tenantId, payload: input.payload, signature: input.signature,
      trustKeys, repository: this.dependencies.approvalEvents,
      idempotencyKey: input.idempotencyKey, now: input.now,
    });
    const auditType = input.payload.eventType === "REVOKED" ? "APPROVAL_REVOKED" :
      input.payload.eventType === "SUPERSEDED" ? "APPROVAL_SUPERSEDED" : "APPROVAL_EVENT_APPENDED";
    await this.appendAudit(actor, input.payload.registerId, input.payload.registerVersion,
      input.idempotencyKey, auditType, "RECORD_APPROVAL_LIFECYCLE_EVENT", "SUCCESS",
      input.payload.reason, input.payload.occurredAt);
    return result;
  }

  async evaluateRegister(input: {
    registerId: string; version: number; idempotencyKey: string; now: Date;
  }): Promise<{
    register: StoredGovernanceRegisterVersion;
    computedDecision: string;
    declaredDecision: string;
    consistent: boolean;
    issues: Array<{ code: string; path: string; message: string }>;
    approvalStates: Record<string, ApprovalLifecycleState>;
  }> {
    const actor = await this.authorize(input.registerId, "GOVERNANCE_REVIEW_EXECUTE");
    const register = await this.dependencies.registers.get({
      tenantId: actor.tenantId, registerId: input.registerId, version: input.version,
    });
    if (!register) throw new GovernanceWorkflowError("REGISTER_NOT_FOUND");
    if (!this.dependencies.validateSnapshot(register.snapshot)) throw new GovernanceWorkflowError("REGISTER_INVALID");
    const snapshot = asRecord(register.snapshot);
    if (!snapshot || !Array.isArray(snapshot.approvals)) throw new GovernanceWorkflowError("REGISTER_INVALID");

    const approvalStates: Record<string, ApprovalLifecycleState> = {};
    const approvals = [];
    for (const role of APPROVAL_ROLES) {
      const events = await this.dependencies.approvalEvents.list({
        tenantId: actor.tenantId, registerId: input.registerId, registerVersion: input.version, role,
      });
      const state = reduceApprovalLifecycle(events.map(item => item.payload), input.now);
      approvalStates[role] = state;
      approvals.push({
        ...((snapshot.approvals.find(item => asRecord(item)?.role === role) as Record<string, unknown> | undefined) ?? {}),
        ...lifecycleApproval(events, state), role,
      });
    }
    const candidate = { ...snapshot, approvals };
    const validation = validateReadinessRegister(candidate, input.now);
    await this.appendAudit(actor, input.registerId, input.version, input.idempotencyKey,
      "DECISION_COMPUTED", "COMPUTE_READINESS_DECISION", "SUCCESS", null, input.now.toISOString());
    return {
      register, computedDecision: validation.computedDecision,
      declaredDecision: validation.declaredDecision, consistent: validation.consistent,
      issues: validation.issues, approvalStates,
    };
  }

  private async authorize(registerId: string, capability: GovernanceWorkflowCapability): Promise<GovernanceWorkflowActor> {
    const actor = await this.dependencies.authorizer.authorize({ registerId, capability });
    if (!actor || !actor.tenantId?.trim() || !actor.actorIssuer?.trim() ||
        !actor.actorSubject?.trim() || !actor.actorRef?.trim() || !actor.requestId?.trim()) {
      throw new GovernanceWorkflowError("FORBIDDEN");
    }
    return actor;
  }

  private async appendAudit(
    actor: GovernanceWorkflowActor, registerId: string, registerVersion: number,
    idempotencyKey: string, eventType: "REGISTER_VERSION_APPENDED" | "APPROVAL_EVENT_APPENDED" |
      "APPROVAL_REVOKED" | "APPROVAL_SUPERSEDED" | "DECISION_COMPUTED",
    action: string, outcome: "SUCCESS", reason: string | null, occurredAt: string,
  ): Promise<void> {
    try {
      const auditId = "gov-audit-" + createHash("sha256")
        .update(actor.tenantId + ":" + registerId + ":" + idempotencyKey).digest("hex").slice(0, 32);
      await this.dependencies.audit.append({
        tenantId: actor.tenantId, idempotencyKey: "governance:" + idempotencyKey,
        payload: {
          auditId, registerId, registerVersion, eventType,
          action, outcome, occurredAt,
          actorIssuer: actor.actorIssuer, actorSubject: actor.actorSubject,
          reason, requestId: actor.requestId,
        },
      });
    } catch {
      throw new GovernanceWorkflowError("AUDIT_UNAVAILABLE");
    }
  }
}
