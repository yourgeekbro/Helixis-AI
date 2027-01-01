import { NextRequest, NextResponse } from "next/server";
import { readBoundedJson } from "../../../../../lib/server/auth/oidc-provider-admin-http";
import { authorizeSamlProviderAdmin, requireSameOrigin } from "../../../../../lib/server/auth/saml-provider-admin-http";
import { callSamlAdminService } from "../../../../../lib/server/auth/saml-admin-service-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext { params: Promise<{ tenantId: string }> }

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Pragma": "no-cache", "X-Content-Type-Options": "nosniff" },
  });
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const { tenantId } = await context.params;
  const authorization = await authorizeSamlProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const result = await callSamlAdminService(
    "GET",
    "/internal/v1/saml/admin/providers?tenantId=" + encodeURIComponent(tenantId),
  );
  if (!result.ok) return noStore({ error: result.error }, result.status);
  if (result.status < 200 || result.status >= 300) return noStore({ error: "SAML_ADMIN_REQUEST_FAILED" }, 502);
  return noStore({ data: result.body });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { tenantId } = await context.params;
  if (!requireSameOrigin(request)) return noStore({ error: "ORIGIN_INVALID" }, 403);
  const authorization = await authorizeSamlProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const body = await readBoundedJson(request);
  if (!body || !body.provider || typeof body.provider !== "object" ||
      Array.isArray(body.provider) || typeof body.rationale !== "string") {
    return noStore({ error: "INPUT_INVALID" }, 400);
  }
  const actor = { ...authorization.actor, rationale: body.rationale };
  const result = await callSamlAdminService("POST", "/internal/v1/saml/admin/providers", {
    actor, payload: body.provider,
  });
  if (!result.ok) return noStore({ error: result.error }, result.status);
  if (result.status < 200 || result.status >= 300) {
    return noStore({ error: "SAML_ADMIN_REQUEST_FAILED" }, result.status);
  }
  return noStore({ data: result.body }, result.status);
}
