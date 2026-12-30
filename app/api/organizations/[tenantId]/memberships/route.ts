import { NextRequest, NextResponse } from "next/server";
import {
  hasOrganizationPermission, jsonApiError, resolveOrganizationApiContext,
} from "../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const resolved = await resolveOrganizationApiContext(request, tenantId, false);
  if (!resolved.ok) return resolved.response;
  if (!hasOrganizationPermission(resolved.context, "organization.members.manage")) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
  const search = request.nextUrl.searchParams;
  const limit = Number(search.get("limit") ?? "50");
  const beforeCreatedAt = search.get("beforeCreatedAt");
  const beforeMembershipId = search.get("beforeMembershipId");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
      (!!beforeCreatedAt !== !!beforeMembershipId)) {
    return jsonApiError("QUERY_INVALID", 400);
  }
  try {
    const members = await resolved.context.repository.listMemberships({
      tenantId, limit,
      ...(beforeCreatedAt && beforeMembershipId
        ? { before: { createdAt: beforeCreatedAt, membershipId: beforeMembershipId } } : {}),
    });
    // A facility-scoped administrator may only discover the facility grants in their own scope.
    // The repository operation applies the same restriction to every attempted delta.
    const visibleFacilityIds = new Set(resolved.context.access.membership.facilityIds);
    const scopedMembers = members.map((member) => ({
      ...member,
      facilityIds: member.facilityIds.filter((facilityId) => visibleFacilityIds.has(facilityId)),
    }));
    const last = scopedMembers.length === limit ? scopedMembers[scopedMembers.length - 1] : null;
    return NextResponse.json({
      members: scopedMembers,
      nextCursor: last ? {
        beforeCreatedAt: last.createdAt,
        beforeMembershipId: last.membershipId,
      } : null,
    }, {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return jsonApiError("MEMBERSHIP_LIST_UNAVAILABLE", 503);
  }
}
