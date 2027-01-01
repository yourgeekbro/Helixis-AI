import { NextRequest, NextResponse } from "next/server";
import { isOrganizationId, readOwnedOrganizationStatus } from "../../../../../lib/server/auth/organization-onboarding";
import { jsonApiError, resolveAuthenticatedApiContext } from "../../../../../lib/server/auth/organization-api-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const resolved = await resolveAuthenticatedApiContext(request);
  if (!resolved.ok) return resolved.response;
  const { tenantId } = await params;
  if (!isOrganizationId(tenantId)) return jsonApiError("ORGANIZATION_NOT_FOUND", 404);
  try {
    const organization = await readOwnedOrganizationStatus(tenantId, resolved.context.principal, resolved.context.repository);
    if (!organization) return jsonApiError("ORGANIZATION_NOT_FOUND", 404);
    return NextResponse.json({ organization }, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch {
    return jsonApiError("ORGANIZATION_STATUS_UNAVAILABLE", 503);
  }
}
