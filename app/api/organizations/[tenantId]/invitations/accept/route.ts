import { NextRequest, NextResponse } from "next/server";
import { readBoundedJson } from "../../../../../../lib/server/auth/bounded-json";
import { isOrganizationId, isInvitationToken } from "../../../../../../lib/server/auth/organization-onboarding";
import { acceptOrganizationInvitation, InvitationError } from "../../../../../../lib/server/auth/invitations";
import {
  jsonApiError, resolveAuthenticatedApiContext,
} from "../../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const resolved = await resolveAuthenticatedApiContext(request, true, "INVITATION_ACCEPT");
  if (!resolved.ok) return resolved.response;
  if (!isOrganizationId(tenantId)) return jsonApiError("REQUEST_INVALID", 400);
  const parsed = await readBoundedJson(request);
  if (!parsed.ok) return jsonApiError(parsed.error, parsed.status);
  const body = parsed.value;
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !isInvitationToken((body as Record<string, unknown>).token)) {
    return jsonApiError("REQUEST_INVALID", 400);
  }
  try {
    const membership = await acceptOrganizationInvitation({
      tenantId,
      token: (body as Record<string, string>).token,
      acceptedAt: new Date().toISOString(),
    }, resolved.context.principal as typeof resolved.context.principal & {
      email: string; emailVerified: boolean;
    }, resolved.context.repository);
    return NextResponse.json({
      membership: {
        membershipId: membership.membershipId,
        tenantId: membership.tenantId,
        status: membership.status,
        roleIds: membership.roleIds,
        facilityIds: membership.facilityIds,
      },
    }, {
      status: 200,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (error) {
    if (error instanceof InvitationError) {
      const statuses: Record<string, number> = {
        VERIFIED_EMAIL_REQUIRED: 403, EMAIL_MISMATCH: 403, NOT_FOUND: 404,
        EXPIRED: 410, ALREADY_USED: 409, ORGANIZATION_INACTIVE: 403,
        IDENTITY_MISMATCH: 409, INPUT_INVALID: 400,
      };
      return jsonApiError(error.code, statuses[error.code] ?? 400);
    }
    return jsonApiError("INVITATION_ACCEPTANCE_FAILED", 503);
  }
}
