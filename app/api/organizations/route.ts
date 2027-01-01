import { NextRequest, NextResponse } from "next/server";
import { OrganizationLifecycleError } from "../../../lib/domain/identity/organization-lifecycle";
import { submitOrganizationRequest } from "../../../lib/server/auth/organization-onboarding";
import { readBoundedJson } from "../../../lib/server/auth/bounded-json";
import { jsonApiError, resolveAuthenticatedApiContext } from "../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const resolved = await resolveAuthenticatedApiContext(request, true, "ONBOARDING_REQUEST");
  if (!resolved.ok) return resolved.response;
  const body = await readBoundedJson(request);
  if (!body.ok) return jsonApiError(body.error, body.status);
  try {
    const organization = await submitOrganizationRequest(body.value, resolved.context.principal, resolved.context.repository);
    return NextResponse.json({ organization }, {
      status: organization.status==="PENDING_REVIEW"?201:200, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (error) {
    if (error instanceof OrganizationLifecycleError) {
      return jsonApiError(error.code, error.code === "EMAIL_NOT_VERIFIED" || error.code === "IDENTITY_INVALID" ? 403 : error.code==="ORGANIZATION_REQUEST_CONFLICT"?409:400);
    }
    return jsonApiError("ORGANIZATION_CREATION_UNAVAILABLE", 503);
  }
}
