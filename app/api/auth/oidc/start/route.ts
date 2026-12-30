import { NextResponse } from "next/server";
import { OpenIdClientAuthenticationAdapter } from "../../../../../lib/server/auth/oidc-provider";
import { getOidcRuntime, getPostgresAuthRepository } from "../../../../../lib/server/auth/postgres-auth-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const configuration = getOidcRuntime();
    const repository = getPostgresAuthRepository(configuration);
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
      { error: "IDENTITY_PROVIDER_UNAVAILABLE", message: "Institutional sign-in is not configured or temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
