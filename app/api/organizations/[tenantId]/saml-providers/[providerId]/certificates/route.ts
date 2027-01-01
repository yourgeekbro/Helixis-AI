import { NextRequest, NextResponse } from "next/server";
import { readBoundedJson } from "../../../../../../../lib/server/auth/oidc-provider-admin-http";
import { authorizeSamlProviderAdmin, requireSameOrigin } from "../../../../../../../lib/server/auth/saml-provider-admin-http";
import { callSamlAdminService } from "../../../../../../../lib/server/auth/saml-admin-service-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext { params: Promise<{ tenantId: string; providerId: string }> }

export async function POST(request: NextRequest, context: RouteContext) {
  const { tenantId, providerId } = await context.params;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId)) {
    return NextResponse.json({ error: "INPUT_INVALID" }, { status: 400 });
  }
  if (!requireSameOrigin(request)) return NextResponse.json({ error: "ORIGIN_INVALID" }, { status: 403 });
  const authorization = await authorizeSamlProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const body = await readBoundedJson(request, 48 * 1024);
  if (!body || typeof body.rationale !== "string" ||
      typeof body.certificateId !== "string" || typeof body.certificatePem !== "string" ||
      typeof body.expectedSha256Fingerprint !== "string") {
    return NextResponse.json({ error: "INPUT_INVALID" }, { status: 400 });
  }
  const result = await callSamlAdminService("POST",
    "/internal/v1/saml/admin/providers/" + encodeURIComponent(providerId) + "/certificates", {
      actor: { ...authorization.actor, rationale: body.rationale },
      payload: {
        certificateId: body.certificateId,
        certificatePem: body.certificatePem,
        expectedSha256Fingerprint: body.expectedSha256Fingerprint,
      },
    });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (result.status < 200 || result.status >= 300) {
    return NextResponse.json({ error: "SAML_ADMIN_REQUEST_FAILED" }, { status: result.status });
  }
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
