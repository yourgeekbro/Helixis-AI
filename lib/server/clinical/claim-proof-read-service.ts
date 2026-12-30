import type { VerifiedIdentity, TenantMembershipRepository } from "../auth/contracts";
import { resolveTenantAccess, requireCapability } from "../auth/tenant-access";
import type { ClaimProofScope } from "../../domain/clinical/postgres-claim-proof-repository";
import type { ClaimProofCursor, ListClaimProofsInput, PostgresClaimProofReadRepository, StoredClaimProof } from "../../domain/clinical/postgres-claim-proof-read-repository";
import type { SignedClaimProofCursorCodec } from "./claim-proof-api-boundary";

export interface ClaimProofSubjectAccessRepository {
  /** Must resolve the opaque subject reference against an authoritative server-side access policy. */
  canReadSubject(input: {
    issuer: string;
    subject: string;
    tenantId: string;
    subjectRef: string;
  }): Promise<boolean>;
}

export interface ClaimProofReadServiceDependencies {
  memberships: TenantMembershipRepository;
  subjects: ClaimProofSubjectAccessRepository;
  proofs: Pick<PostgresClaimProofReadRepository, "get" | "list">;
  cursorCodec: Pick<SignedClaimProofCursorCodec, "decode">;
  now?: () => number;
}

export type ClaimProofReadDenial =
  | "TENANT_REQUIRED"
  | "IDENTITY_INVALID"
  | "MEMBERSHIP_NOT_FOUND"
  | "MEMBERSHIP_INACTIVE"
  | "MEMBERSHIP_SCOPE_MISMATCH"
  | "CAPABILITY_DENIED"
  | "SUBJECT_ACCESS_DENIED"
  | "INVALID_REQUEST"
  | "CURSOR_INVALID";

export interface ClaimProofReadPage {
  items: StoredClaimProof[];
  nextCursor: ClaimProofCursor | null;
}

export interface ClaimProofReadAuditContext {
  /** Set only after an active membership has been matched to the verified identity. */
  tenantId: string;
  actor: { issuer: string; subject: string };
}

export type ClaimProofReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: ClaimProofReadDenial; auditContext?: ClaimProofReadAuditContext };

export interface GetClaimProofInput {
  principal: VerifiedIdentity;
  requestedTenantId: string;
  subjectRef: string;
  proofId: string;
}

export interface ListClaimProofsRequest extends ClaimProofScope {
  principal: VerifiedIdentity;
  limit?: number;
  cursorToken?: string;
}

/**
 * Authorization façade for persisted claim-proof reads.
 *
 * The caller must supply an identity produced by a trusted authentication
 * adapter. Tenant and subject selectors are treated as untrusted input and
 * independently resolved before the repository is called.
 */
export class ClaimProofReadService {
  constructor(private readonly dependencies: ClaimProofReadServiceDependencies) {}

  async get(input: GetClaimProofInput): Promise<ClaimProofReadResult<StoredClaimProof | null>> {
    if (!input.requestedTenantId?.trim() || input.requestedTenantId.length > 128 || !input.subjectRef?.trim() || input.subjectRef.length > 256 || !input.proofId?.trim() || input.proofId.length > 256) {
      return { ok: false, reason: "INVALID_REQUEST" };
    }
    const access = await resolveTenantAccess(
      input.principal,
      input.requestedTenantId,
      this.dependencies.memberships,
      this.dependencies.now,
    );
    if (!access.ok) return { ok: false, reason: access.reason };
    if (!requireCapability(access.context, "clinical:medication-review:read")) {
      return {
        ok: false,
        reason: "CAPABILITY_DENIED",
        auditContext: {
          tenantId: access.context.tenantId,
          actor: { issuer: access.context.principal.issuer, subject: access.context.principal.subject },
        },
      };
    }
    const allowed = await this.dependencies.subjects.canReadSubject({
      issuer: access.context.principal.issuer,
      subject: access.context.principal.subject,
      tenantId: access.context.tenantId,
      subjectRef: input.subjectRef,
    });
    if (!allowed) return {
      ok: false,
      reason: "SUBJECT_ACCESS_DENIED",
      auditContext: {
        tenantId: access.context.tenantId,
        actor: { issuer: access.context.principal.issuer, subject: access.context.principal.subject },
      },
    };

    const scope: ClaimProofScope = {
      tenantId: access.context.tenantId,
      subjectRef: input.subjectRef,
    };
    return {
      ok: true,
      value: await this.dependencies.proofs.get({ ...scope, proofId: input.proofId }),
    };
  }

  async list(input: ListClaimProofsRequest): Promise<ClaimProofReadResult<ClaimProofReadPage>> {
    if (!input.tenantId?.trim() || input.tenantId.length > 128 || !input.subjectRef?.trim() || input.subjectRef.length > 256) {
      return { ok: false, reason: "INVALID_REQUEST" };
    }
    if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)) {
      return { ok: false, reason: "INVALID_REQUEST" };
    }
    if (input.cursorToken !== undefined && (input.cursorToken.length < 20 || input.cursorToken.length > 2048)) {
      return { ok: false, reason: "INVALID_REQUEST" };
    }
    const access = await resolveTenantAccess(
      input.principal,
      input.tenantId,
      this.dependencies.memberships,
      this.dependencies.now,
    );
    if (!access.ok) return { ok: false, reason: access.reason };
    if (!requireCapability(access.context, "clinical:medication-review:read")) {
      return {
        ok: false,
        reason: "CAPABILITY_DENIED",
        auditContext: { tenantId: access.context.tenantId, actor: { issuer: access.context.principal.issuer, subject: access.context.principal.subject } },
      };
    }
    const allowed = await this.dependencies.subjects.canReadSubject({
      issuer: access.context.principal.issuer,
      subject: access.context.principal.subject,
      tenantId: access.context.tenantId,
      subjectRef: input.subjectRef,
    });
    if (!allowed) return {
      ok: false,
      reason: "SUBJECT_ACCESS_DENIED",
      auditContext: { tenantId: access.context.tenantId, actor: { issuer: access.context.principal.issuer, subject: access.context.principal.subject } },
    };

    let before: ClaimProofCursor | undefined;
    if (input.cursorToken !== undefined) {
      const decoded = this.dependencies.cursorCodec.decode(input.cursorToken, { tenantId: access.context.tenantId, subjectRef: input.subjectRef });
      if (!decoded) return { ok: false, reason: "CURSOR_INVALID", auditContext: { tenantId: access.context.tenantId, actor: { issuer: access.context.principal.issuer, subject: access.context.principal.subject } } };
      before = decoded;
    }
    const pageSize = input.limit ?? 25;
    const repositoryInput: ListClaimProofsInput = {
      tenantId: access.context.tenantId,
      subjectRef: input.subjectRef,
      limit: pageSize + 1,
      ...(before === undefined ? {} : { before }),
    };
    const records = await this.dependencies.proofs.list(repositoryInput);
    const hasMore = records.length > pageSize;
    const items = records.slice(0, pageSize);
    const last = items[items.length - 1];
    return { ok: true, value: { items, nextCursor: hasMore && last ? { evaluatedAt: last.evaluatedAt, proofId: last.proofId } : null } };
  }
}
