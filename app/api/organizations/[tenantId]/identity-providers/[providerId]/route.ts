import { NextResponse } from "next/server";
import {
  authorizeOidcProviderAdmin, adminError, readBoundedJson,
} from "../../../../../../lib/server/auth/oidc-provider-admin-http";
import { getPostgresAuthDatabase } from "../../../../../../lib/server/auth/postgres-auth-runtime";
import {
  PostgresOidcProviderAdministrationRepository,
  type OidcProviderAdminConfiguration,
} from "../../../../../../lib/server/auth/postgres-oidc-provider-admin-repository";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
interface RouteContext { params: Promise<{ tenantId: string; providerId: string }> }
function repository() {
  return new PostgresOidcProviderAdministrationRepository(getPostgresAuthDatabase());
}
export async function POST(request: Request, context: RouteContext) {
  const { tenantId, providerId } = await context.params;
  const authorization = await authorizeOidcProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const body = await readBoundedJson(request);
  if (!body || typeof body.action !== "string" ||
      !Number.isSafeInteger(body.expectedVersion) || typeof body.rationale !== "string") {
    return adminError("INPUT_INVALID");
  }
  const repo = repository();
  const common = {
    actor: authorization.actor, providerId, expectedVersion: body.expectedVersion as number,
    rationale: body.rationale,
  };
  let result;
  switch (body.action) {
    case "update":
      if (!body.provider || typeof body.provider !== "object" || Array.isArray(body.provider)) {
        return adminError("INPUT_INVALID");
      }
      result = await repo.updateConfiguration({
        ...common,
        provider: body.provider as OidcProviderAdminConfiguration,
      });
      break;
    case "request-enable":
      result = await repo.requestEnable(common);
      break;
    case "approve-enable":
      result = await repo.approveEnable(common);
      break;
    case "disable":
      result = await repo.disable(common);
      break;
    default:
      return adminError("INPUT_INVALID");
  }
  if (!result.ok) return adminError(result.reason);
  return NextResponse.json(
    { data: result.value }, { headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } },
  );
}
