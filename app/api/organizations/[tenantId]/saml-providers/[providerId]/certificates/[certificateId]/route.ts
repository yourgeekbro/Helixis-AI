import { NextRequest, NextResponse } from "next/server";
import { readBoundedJson } from "../../../../../../../../lib/server/auth/oidc-provider-admin-http";
import { authorizeSamlProviderAdmin, requireSameOrigin } from "../../../../../../../../lib/server/auth/saml-provider-admin-http";
import { callSamlAdminService } from "../../../../../../../../lib/server/auth/saml-admin-service-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext { params: Promise<{ tenantId: string; providerId: string; certificateId: string }> }

export async function POST(request: NextRequest, context: RouteContext) {
  const { tenantId, providerId, certificateId } = await context.params;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId) ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(certificateId)) {
    return NextResponse.json({ error: "INPUT_INVALID" }, { status: 400 });
  }
  if (!requireSameOrigin(request)) return NextResponse.json({ error: "ORIGIN_INVALID" }, { status: 403 });
  const authorization = await authorizeSamlProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const body = await readBoundedJson(request);
  if (!body || typeof body.action !== "string" ||
      !["retire", "revoke"].includes(body.action) || typeof body.rationale !== "string" ||
      body.confirmation !== "CONFIRM") {
    return NextResponse.json({ error: "INPUT_INVALID" }, { status: 400 });
  }
  const result = await callSamlAdminService("POST",
    "/internal/v1/saml/admin/providers/" + encodeURIComponent(providerId) +
    "/certificates/" + encodeURIComponent(certificateId) + "/" + body.action, {
      actor: { ...authorization.actor, rationale: body.rationale },
      payload: { confirmation: "CONFIRM" },
    });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (result.status < 200 || result.status >= 300) {
    return NextResponse.json({ error: "SAML_ADMIN_REQUEST_FAILED" }, { status: result.status });
  }
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
