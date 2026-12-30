import { NextRequest, NextResponse } from "next/server";
import {
  hasOrganizationPermission, jsonApiError, resolveOrganizationApiContext,
} from "../../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string; invitationId: string }> },
) {
  const { tenantId, invitationId } = await params;
  const resolved = await resolveOrganizationApiContext(request, tenantId, true);
  if (!resolved.ok) return resolved.response;
  if (!hasOrganizationPermission(resolved.context, "organization.members.manage")) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
  try {
    const result = await resolved.context.repository.revokeInvitation({
      tenantId,
      invitationId,
      actorMembershipId: resolved.context.access.membership.membershipId,
      actorIssuer: resolved.context.principal.issuer,
      actorSubject: resolved.context.principal.subject,
    });
    const statuses: Record<string, number> = {
      REVOKED: 200, NOT_FOUND: 404, ORGANIZATION_INACTIVE: 403,
      ACTOR_MEMBERSHIP_INACTIVE: 403, PERMISSION_DENIED: 403,
      ALREADY_USED: 409, EXPIRED: 410,
    };
    const status = statuses[result] ?? 500;
    return NextResponse.json(
      result === "REVOKED" ? { status: result } : { error: result },
      { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
    );
  } catch {
    return jsonApiError("INVITATION_REVOCATION_FAILED", 503);
  }
}
