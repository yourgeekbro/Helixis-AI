import { NextRequest, NextResponse } from "next/server";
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
  const resolved = await resolveAuthenticatedApiContext(request, true);
  if (!resolved.ok) return resolved.response;
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return jsonApiError("JSON_REQUIRED", 415);
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 4096) {
    return jsonApiError("REQUEST_TOO_LARGE", 413);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonApiError("REQUEST_INVALID", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof (body as Record<string, unknown>).token !== "string") {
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
