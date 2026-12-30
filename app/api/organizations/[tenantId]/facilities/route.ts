import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  createFacility,
  OrganizationLifecycleError,
} from "../../../../../lib/domain/identity/organization-lifecycle";
import {
  hasOrganizationPermission,
  jsonApiError,
  resolveOrganizationApiContext,
} from "../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const resolved = await resolveOrganizationApiContext(request, tenantId, true);
  if (!resolved.ok) return resolved.response;
  if (!hasOrganizationPermission(resolved.context, "organization.facilities.manage")) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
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
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonApiError("REQUEST_INVALID", 400);
  }
  const value = body as Record<string, unknown>;
  if (typeof value.name !== "string" || typeof value.timeZone !== "string") {
    return jsonApiError("REQUEST_INVALID", 400);
  }

  try {
    const facility = await createFacility({
      facilityId: randomUUID(),
      tenantId,
      name: value.name,
      timeZone: value.timeZone,
    }, resolved.context.access, resolved.context.repository, new Date().toISOString());
    return NextResponse.json({ facility }, {
      status: 201,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (error) {
    if (error instanceof OrganizationLifecycleError) {
      return jsonApiError(
        error.code,
        error.code === "FACILITY_PERMISSION_DENIED" ? 403 : 400,
      );
    }
    if (error instanceof Error) {
      const statuses: Record<string, number> = {
        PERMISSION_DENIED: 403,
        ACTOR_MEMBERSHIP_INACTIVE: 403,
        ORGANIZATION_INACTIVE: 403,
        FACILITY_INPUT_INVALID: 400,
      };
      if (statuses[error.message]) return jsonApiError(error.message, statuses[error.message]);
    }
    return jsonApiError("FACILITY_CREATION_FAILED", 503);
  }
}
