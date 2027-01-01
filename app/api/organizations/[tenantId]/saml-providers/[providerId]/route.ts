import { NextRequest, NextResponse } from "next/server";
import { readBoundedJson } from "../../../../../../lib/server/auth/oidc-provider-admin-http";
import { authorizeSamlProviderAdmin, requireSameOrigin } from "../../../../../../lib/server/auth/saml-provider-admin-http";
import { callSamlAdminService } from "../../../../../../lib/server/auth/saml-admin-service-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext { params: Promise<{ tenantId: string; providerId: string }> }

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Pragma": "no-cache", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { tenantId, providerId } = await context.params;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId)) {
    return noStore({ error: "INPUT_INVALID" }, 400);
  }
  if (!requireSameOrigin(request)) return noStore({ error: "ORIGIN_INVALID" }, 403);
  const authorization = await authorizeSamlProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const body = await readBoundedJson(request);
  if (!body || typeof body.action !== "string" || typeof body.rationale !== "string" ||
      !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1) {
    return noStore({ error: "INPUT_INVALID" }, 400);
  }

  const actor = { ...authorization.actor, rationale: body.rationale };
  const expectedVersion = body.expectedVersion as number;
  let path: string;
  let payload: unknown;
  switch (body.action) {
    case "update":
      if (!body.draft || typeof body.draft !== "object" || Array.isArray(body.draft)) {
        return noStore({ error: "INPUT_INVALID" }, 400);
      }
      path = "/internal/v1/saml/admin/providers/" + encodeURIComponent(providerId) + "/configuration";
      payload = { actor, payload: { expectedVersion, draft: body.draft } };
      break;
    case "request-enable":
      path = "/internal/v1/saml/admin/providers/" + encodeURIComponent(providerId) + "/enable-request";
      payload = { actor, payload: { expectedVersion } };
      break;
    case "approve-enable":
      path = "/internal/v1/saml/admin/providers/" + encodeURIComponent(providerId) + "/enable-approval";
      payload = { actor, payload: { expectedVersion } };
      break;
    case "disable":
      path = "/internal/v1/saml/admin/providers/" + encodeURIComponent(providerId) + "/disable";
      payload = { actor, payload: { expectedVersion } };
      break;
    default:
      return noStore({ error: "INPUT_INVALID" }, 400);
  }

  const result = await callSamlAdminService("POST", path, payload);
  if (!result.ok) return noStore({ error: result.error }, result.status);
  if (result.status < 200 || result.status >= 300) {
    return noStore({ error: "SAML_ADMIN_REQUEST_FAILED" }, result.status);
  }
  return noStore({ data: result.body });
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const { tenantId, providerId } = await context.params;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId)) {
    return noStore({ error: "INPUT_INVALID" }, 400);
  }
  const authorization = await authorizeSamlProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const [events, certificates] = await Promise.all([
    callSamlAdminService("GET", "/internal/v1/saml/admin/providers/" +
      encodeURIComponent(providerId) + "/events?tenantId=" + encodeURIComponent(tenantId)),
    callSamlAdminService("GET", "/internal/v1/saml/admin/providers/" +
      encodeURIComponent(providerId) + "/certificates?tenantId=" + encodeURIComponent(tenantId)),
  ]);
  if (!events.ok || !certificates.ok) return noStore({ error: "SAML_ADMIN_SERVICE_UNAVAILABLE" }, 503);
  if (events.status < 200 || events.status >= 300 || certificates.status < 200 || certificates.status >= 300) {
    return noStore({ error: "SAML_ADMIN_REQUEST_FAILED" }, 502);
  }
  return noStore({ events: events.body, certificates: certificates.body });
}
