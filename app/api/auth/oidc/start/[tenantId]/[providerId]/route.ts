import { NextResponse } from "next/server";
import { OpenIdClientAuthenticationAdapter } from "../../../../../../../lib/server/auth/oidc-provider";
import { loadInstitutionOidcRuntime } from "../../../../../../../lib/server/auth/institution-oidc-runtime";
import { getPostgresAuthRepository } from "../../../../../../../lib/server/auth/postgres-auth-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { tenantId, providerId } = await context.params;
    const { runtime: configuration, infrastructure } = await loadInstitutionOidcRuntime({ tenantId, providerId });
    const repository = getPostgresAuthRepository(infrastructure);
    const adapter = new OpenIdClientAuthenticationAdapter(configuration);
    const authorizationUrl = await adapter.createAuthorizationUrl({
      configuration, transactions: repository, now: new Date().toISOString(),
    });
    const response = NextResponse.redirect(authorizationUrl, { status: 302 });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Pragma", "no-cache");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    return NextResponse.json(
      { error: "IDENTITY_PROVIDER_UNAVAILABLE" },
      { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
