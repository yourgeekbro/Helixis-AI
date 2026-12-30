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
  if (!hasOrganizationPermission(resolved.context, "organization.audit.read")) {
    return jsonApiError("PERMISSION_DENIED", 403);
  }
  const search = request.nextUrl.searchParams;
  const parsedLimit = Number(search.get("limit") ?? "50");
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
    return jsonApiError("LIMIT_INVALID", 400);
  }
  const occurredAt = search.get("beforeOccurredAt");
  const eventId = search.get("beforeEventId");
  if ((occurredAt && !eventId) || (!occurredAt && eventId)) {
    return jsonApiError("CURSOR_INVALID", 400);
  }
  try {
    const events = await resolved.context.repository.listAccessEvents({
      tenantId,
      limit: parsedLimit,
      ...(occurredAt && eventId ? { before: { occurredAt, eventId } } : {}),
    });
    const next = events.length === parsedLimit ? events[events.length - 1] : null;
    return NextResponse.json({
      events,
      nextCursor: next ? { beforeOccurredAt: next.occurredAt, beforeEventId: next.eventId } : null,
    }, {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return jsonApiError("ACCESS_AUDIT_UNAVAILABLE", 503);
  }
}
