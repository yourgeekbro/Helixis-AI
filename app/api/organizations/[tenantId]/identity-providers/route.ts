import { NextRequest, NextResponse } from "next/server";
import { authorizeOidcProviderAdmin, adminError, readBoundedJson } from "../../../../../lib/server/auth/oidc-provider-admin-http";
import { getPostgresAuthDatabase } from "../../../../../lib/server/auth/postgres-auth-runtime";
import { PostgresOidcProviderAdministrationRepository } from "../../../../../lib/server/auth/postgres-oidc-provider-admin-repository";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
interface RouteContext { params: Promise<{ tenantId: string }> }
function repository() {
  return new PostgresOidcProviderAdministrationRepository(getPostgresAuthDatabase());
}
export async function GET(request: NextRequest, context: RouteContext) {
  const { tenantId } = await context.params;
  const providerId = request.nextUrl.searchParams.get("historyFor");
  // Provider inventory is read-only and may be viewed before step-up so an
  // administrator can identify an enabled IdP to use for fresh MFA.
  // Audit history and all mutations continue to require recent MFA.
  const authorization = await authorizeOidcProviderAdmin(tenantId, !!providerId);
  if (!authorization.ok) return authorization.response;
  const repo = repository();
  const result = providerId
    ? await repo.listEvents(authorization.actor, providerId)
    : await repo.listProviders(authorization.actor);
  if (!result.ok) return adminError(result.reason);
  return NextResponse.json(
    { data: result.value },
    { headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } },
  );
}
export async function POST(request: NextRequest, context: RouteContext) {
  const { tenantId } = await context.params;
  const authorization = await authorizeOidcProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;
  const body = await readBoundedJson(request);
  if (!body || !body.provider || typeof body.provider !== "object" ||
      Array.isArray(body.provider) || typeof body.rationale !== "string") {
    return adminError("INPUT_INVALID");
  }
  const result = await repository().register({
    actor: authorization.actor,
    provider: body.provider as Parameters<PostgresOidcProviderAdministrationRepository["register"]>[0]["provider"],
    rationale: body.rationale,
  });
  if (!result.ok) return adminError(result.reason);
  return NextResponse.json(
    { data: result.value }, { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
