import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createOrganizationInvitation, InvitationError } from "../../../../../lib/server/auth/invitations";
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
  const limit = Number(request.nextUrl.searchParams.get("limit") ?? "50");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonApiError("LIMIT_INVALID", 400);
  }
  try {
    const invitations = await resolved.context.repository.listInvitations({ tenantId, limit });
    // Invitation rows may have been created by other scoped administrators.
    // Do not disclose facility identifiers outside the current actor's own scope.
    const visibleFacilityIds = new Set(resolved.context.access.membership.facilityIds);
    const scopedInvitations = invitations.map((invitation) => ({
      ...invitation,
      facilityIds: invitation.facilityIds.filter((facilityId) => visibleFacilityIds.has(facilityId)),
    }));
    return NextResponse.json({ invitations: scopedInvitations }, {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return jsonApiError("INVITATION_LIST_UNAVAILABLE", 503);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const resolved = await resolveOrganizationApiContext(request, tenantId, true);
  if (!resolved.ok) return resolved.response;
  if (!hasOrganizationPermission(resolved.context, "organization.members.manage")) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) return jsonApiError("JSON_REQUIRED", 415);
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 16384) {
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
  if (typeof value.email !== "string" ||
      !Array.isArray(value.roleIds) || !value.roleIds.every((entry) => typeof entry === "string") ||
      !Array.isArray(value.facilityIds) || !value.facilityIds.every((entry) => typeof entry === "string")) {
    return jsonApiError("REQUEST_INVALID", 400);
  }
  const now = new Date();
  try {
    const result = await createOrganizationInvitation({
      invitationId: randomUUID(),
      email: value.email,
      roleIds: value.roleIds as string[],
      facilityIds: value.facilityIds as string[],
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    }, resolved.context.access, resolved.context.repository, now.toISOString());
    return NextResponse.json({
      invitation: result.invitation,
      token: result.token,
      delivery: "NOT_CONFIGURED",
    }, {
      status: 201,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (error) {
    if (error instanceof InvitationError) {
      const status = error.code === "PERMISSION_DENIED" || error.code.includes("DENIED") ? 403 : 400;
      return jsonApiError(error.code, status);
    }
    return jsonApiError("INVITATION_CREATION_FAILED", 503);
  }
}
