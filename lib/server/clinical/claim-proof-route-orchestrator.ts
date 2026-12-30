import { randomUUID } from "node:crypto";
import type { VerifiedIdentity } from "../auth/contracts";
import type { ClaimProofReadService } from "./claim-proof-read-service";
import type { SignedClaimProofCursorCodec, ParsedClaimProofListQuery } from "./claim-proof-api-boundary";
import { parseClaimProofListQuery } from "./claim-proof-api-boundary";
import type { ClaimProofAuditReason } from "./claim-proof-http-contracts";
import {
  claimProofInternalError,
  createClaimProofAuditEvent,
  mapClaimProofReadDenial,
  toClaimProofApiResponse,
  type ClaimProofApiError,
} from "./claim-proof-http-contracts";

export interface ClaimProofRequestIdentityResolver {
  /** Must verify the institution-issued session/token; never trust request-supplied identity fields. */
  resolve(request: Request): Promise<VerifiedIdentity | null>;
}
export interface ClaimProofAuditWriter {
  append(event: ReturnType<typeof createClaimProofAuditEvent>): Promise<"APPENDED" | "ALREADY_RECORDED">;
}
export interface ClaimProofRouteOrchestratorDependencies {
  identity: ClaimProofRequestIdentityResolver;
  reads: Pick<ClaimProofReadService, "get" | "list">;
  cursorCodec: Pick<SignedClaimProofCursorCodec, "encode">;
  audit: ClaimProofAuditWriter;
  now?: () => number;
}
type QueryResult = { ok: true; tenantId: string; subjectRef: string } | { ok: false };

function auditReason(reason: string): ClaimProofAuditReason | undefined {
  if (reason === "CAPABILITY_DENIED" || reason === "SUBJECT_ACCESS_DENIED" || reason === "CURSOR_INVALID") return reason;
  return undefined;
}

function parseGetQuery(params: URLSearchParams): QueryResult {
  const allowed = new Set(["tenantId", "subjectRef"]);
  for (const key of params.keys()) if (!allowed.has(key)) return { ok: false };
  for (const key of allowed) if (params.getAll(key).length !== 1) return { ok: false };
  const tenantId = params.get("tenantId");
  const subjectRef = params.get("subjectRef");
  if (!tenantId?.trim() || tenantId.length > 128 || !subjectRef?.trim() || subjectRef.length > 256) return { ok: false };
  return { ok: true, tenantId, subjectRef };
}

function json<T>(status: number, body: T, requestId: string): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Request-ID": requestId } });
}

/**
 * Framework-neutral orchestration for a future GET proof route.
 * It does not create a Next.js route or authenticate identities itself.
 */
export class ClaimProofRouteOrchestrator {
  private readonly now: () => number;
  constructor(private readonly dependencies: ClaimProofRouteOrchestratorDependencies) {
    this.now = dependencies.now ?? Date.now;
  }

  async list(request: Request): Promise<Response> {
    const requestId = randomUUID();
    try {
      const principal = await this.dependencies.identity.resolve(request);
      if (!principal) {
        return json(404, { error: { code: "NOT_FOUND", message: "The requested resource was not found." } } satisfies ClaimProofApiError, requestId);
      }
      const parsed = parseClaimProofListQuery(new URL(request.url).searchParams);
      if (!parsed.ok) {
        return json(400, { error: { code: "INVALID_REQUEST", message: "The request is invalid." } } satisfies ClaimProofApiError, requestId);
      }
      const query: ParsedClaimProofListQuery = parsed.value;
      const result = await this.dependencies.reads.list({ principal, ...query });
      if (!result.ok) {
        const reason = auditReason(result.reason);
        if (result.auditContext && reason) {
          await this.dependencies.audit.append(createClaimProofAuditEvent({
            occurredAt: new Date(this.now()).toISOString(),
            requestId,
            actor: result.auditContext.actor,
            tenantId: result.auditContext.tenantId,
            action: "READ_LIST",
            outcome: "DENIED",
            reason,
          }));
        }
        const denied = mapClaimProofReadDenial(result.reason);
        return json(denied.status, denied.body, requestId);
      }
      const items = result.value.items.map(toClaimProofApiResponse);
      const nextCursor = result.value.nextCursor
        ? this.dependencies.cursorCodec.encode({ tenantId: query.tenantId, subjectRef: query.subjectRef }, result.value.nextCursor)
        : null;
      await this.dependencies.audit.append(createClaimProofAuditEvent({
        occurredAt: new Date(this.now()).toISOString(),
        requestId,
        actor: { issuer: principal.issuer, subject: principal.subject },
        tenantId: query.tenantId,
        action: "READ_LIST",
        outcome: "SUCCESS",
      }));
      return json(200, { items, nextCursor }, requestId);
    } catch {
      const failure = claimProofInternalError();
      return json(failure.status, failure.body, requestId);
    }
  }
  async get(request: Request, proofId: string): Promise<Response> {
    const requestId = randomUUID();
    try {
      const principal = await this.dependencies.identity.resolve(request);
      if (!principal) {
        return json(404, { error: { code: "NOT_FOUND", message: "The requested resource was not found." } } satisfies ClaimProofApiError, requestId);
      }
      const query = parseGetQuery(new URL(request.url).searchParams);
      if (!query.ok || !proofId?.trim() || proofId.length > 256) {
        return json(400, { error: { code: "INVALID_REQUEST", message: "The request is invalid." } } satisfies ClaimProofApiError, requestId);
      }

      const result = await this.dependencies.reads.get({
        principal,
        requestedTenantId: query.tenantId,
        subjectRef: query.subjectRef,
        proofId,
      });
      if (!result.ok) {
        // Only the read service can attach this context, and it does so only
        // after resolving an active membership bound to the verified identity.
        // Never derive the audit tenant or actor from request selectors.
        const reason = auditReason(result.reason);
        if (result.auditContext && reason) {
          await this.dependencies.audit.append(createClaimProofAuditEvent({
            occurredAt: new Date(this.now()).toISOString(),
            requestId,
            actor: result.auditContext.actor,
            tenantId: result.auditContext.tenantId,
            action: "READ_ONE",
            outcome: "DENIED",
            reason,
          }));
        }
        const denied = mapClaimProofReadDenial(result.reason);
        return json(denied.status, denied.body, requestId);
      }

      // Authorization succeeded. Persist the metadata-only audit event before
      // projecting or returning any clinical claim/proof content.
      await this.dependencies.audit.append(createClaimProofAuditEvent({
        occurredAt: new Date(this.now()).toISOString(),
        requestId,
        actor: { issuer: principal.issuer, subject: principal.subject },
        tenantId: query.tenantId,
        action: "READ_ONE",
        outcome: "SUCCESS",
      }));

      if (result.value === null) {
        return json(404, { error: { code: "NOT_FOUND", message: "The requested resource was not found." } } satisfies ClaimProofApiError, requestId);
      }
      return json(200, toClaimProofApiResponse(result.value), requestId);
    } catch {
      // In particular, an audit persistence error must fail closed: no clinical
      // response is emitted unless the durable audit append was acknowledged.
      const failure = claimProofInternalError();
      return json(failure.status, failure.body, requestId);
    }
  }
}
