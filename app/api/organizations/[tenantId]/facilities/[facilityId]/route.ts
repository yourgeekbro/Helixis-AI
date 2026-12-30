import { NextRequest, NextResponse } from "next/server";
import {
  hasOrganizationPermission,
  jsonApiError,
  resolveOrganizationApiContext,
} from "../../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string; facilityId: string }> },
) {
  const { tenantId, facilityId } = await params;
  const resolved = await resolveOrganizationApiContext(request, tenantId, true);
  if (!resolved.ok) return resolved.response;
  if (!hasOrganizationPermission(resolved.context, "organization.facilities.manage")) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return jsonApiError("JSON_REQUIRED", 415);
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 2048) {
    return jsonApiError("REQUEST_TOO_LARGE", 413);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonApiError("REQUEST_INVALID", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonApiError("REQUEST_INVALID", 400);
  }
  const action = (body as Record<string, unknown>).action;
  if (action !== "SUSPEND" && action !== "REACTIVATE") {
    return jsonApiError("ACTION_INVALID", 400);
  }

  try {
    const result = await resolved.context.repository.changeFacilityStatus({
      tenantId,
      facilityId,
      action,
      actorMembershipId: resolved.context.access.membership.membershipId,
      actorIssuer: resolved.context.principal.issuer,
      actorSubject: resolved.context.principal.subject,
    });
    const statuses: Record<string, number> = {
      UPDATED: 200,
      NOT_FOUND: 404,
      ORGANIZATION_INACTIVE: 403,
      ACTOR_MEMBERSHIP_INACTIVE: 403,
      PERMISSION_DENIED: 403,
      FACILITY_SCOPE_DENIED: 403,
      INVALID_TRANSITION: 409,
    };
    const status = statuses[result] ?? 500;
    return NextResponse.json(
      result === "UPDATED" ? { status: result, facilityId, action } : { error: result },
      { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
    );
  } catch {
    return jsonApiError("FACILITY_STATUS_UPDATE_FAILED", 503);
  }
}
