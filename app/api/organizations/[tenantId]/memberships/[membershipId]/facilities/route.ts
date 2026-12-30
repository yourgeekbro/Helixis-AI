import { NextRequest, NextResponse } from "next/server";
import {
  hasOrganizationPermission,
  jsonApiError,
  resolveOrganizationApiContext,
} from "../../../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string; membershipId: string }> },
) {
  const { tenantId, membershipId } = await params;
  const resolved = await resolveOrganizationApiContext(request, tenantId, true);
  if (!resolved.ok) return resolved.response;
  if (
    !hasOrganizationPermission(resolved.context, "organization.members.manage") ||
    !hasOrganizationPermission(resolved.context, "organization.facilities.manage")
  ) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return jsonApiError("JSON_REQUIRED", 415);
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 8192) {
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
  const value = body as Record<string, unknown>;
  const grantFacilityIds = value.grantFacilityIds;
  const revokeFacilityIds = value.revokeFacilityIds;
  const validIds = (ids: unknown): ids is string[] =>
    Array.isArray(ids) &&
    ids.length <= 100 &&
    ids.every((id) => typeof id === "string" && !!id.trim() && id.length <= 128) &&
    new Set(ids).size === ids.length;
  if (
    !validIds(grantFacilityIds) ||
    !validIds(revokeFacilityIds) ||
    (!grantFacilityIds.length && !revokeFacilityIds.length) ||
    grantFacilityIds.some((id) => revokeFacilityIds.includes(id))
  ) {
    return jsonApiError("FACILITY_SCOPE_INPUT_INVALID", 400);
  }

  try {
    const result = await resolved.context.repository.changeMembershipFacilities({
      tenantId,
      targetMembershipId: membershipId,
      grantFacilityIds,
      revokeFacilityIds,
      actorMembershipId: resolved.context.access.membership.membershipId,
      actorIssuer: resolved.context.principal.issuer,
      actorSubject: resolved.context.principal.subject,
    });
    const statuses: Record<string, number> = {
      UPDATED: 200,
      NO_CHANGE: 200,
      NOT_FOUND: 404,
      ORGANIZATION_INACTIVE: 403,
      ACTOR_MEMBERSHIP_INACTIVE: 403,
      PERMISSION_DENIED: 403,
      FACILITY_SCOPE_DENIED: 403,
      SELF_CHANGE_DENIED: 409,
      OWNER_CHANGE_DENIED: 409,
      ALREADY_INACTIVE: 409,
    };
    const status = statuses[result.status] ?? 500;
    return NextResponse.json(
      result.status === "UPDATED" || result.status === "NO_CHANGE"
        ? result
        : { error: result.status },
      { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "FACILITY_SCOPE_INPUT_INVALID") {
      return jsonApiError(error.message, 400);
    }
    return jsonApiError("FACILITY_SCOPE_UPDATE_FAILED", 503);
  }
}
