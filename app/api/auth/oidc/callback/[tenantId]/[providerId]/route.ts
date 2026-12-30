import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { OpenIdClientAuthenticationAdapter } from "../../../../../../../lib/server/auth/oidc-provider";
import { loadInstitutionOidcRuntime } from "../../../../../../../lib/server/auth/institution-oidc-runtime";
import { loadOidcInfrastructureConfiguration } from "../../../../../../../lib/server/auth/oidc-runtime-config";
import { getPostgresAuthRepository } from "../../../../../../../lib/server/auth/postgres-auth-runtime";
import { HELIXIS_SESSION_COOKIE } from "../../../../../../../lib/server/auth/require-current-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}
function failed(origin: string) {
  const response = NextResponse.redirect(new URL("/sign-in?authError=unavailable", origin), { status: 303 });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

export async function GET(request: NextRequest, context: RouteContext) {
  let origin: string | undefined;
  let state: string | null = null;
  let repository: ReturnType<typeof getPostgresAuthRepository> | undefined;
  try {
    const infrastructure = loadOidcInfrastructureConfiguration();
    origin = infrastructure.appOrigin;
    repository = getPostgresAuthRepository(infrastructure);
    const { tenantId, providerId } = await context.params;
    const incoming = new URL(request.url);
    const code = incoming.searchParams.get("code");
    state = incoming.searchParams.get("state");
    if (incoming.searchParams.has("error")) {
      if (state && state.length <= 512) await repository.consume(sha256(state), new Date().toISOString());
      return failed(origin);
    }
    const issuer = incoming.searchParams.get("iss") ?? undefined;
    if (!code || !state || code.length > 4096 || state.length > 512) return failed(origin);
    const { runtime: configuration } = await loadInstitutionOidcRuntime({ tenantId, providerId }, infrastructure);
    const adapter = new OpenIdClientAuthenticationAdapter(configuration);
    const principal = await adapter.completeAuthorizationCallback({
      configuration, transactions: repository, authorizationCode: code, state,
      authorizationResponseIssuer: issuer, now: new Date().toISOString(),
    });
    const issued = await repository.createSession(principal, configuration.sessionTtlSeconds);
    const response = NextResponse.redirect(new URL("/dashboard", origin), { status: 303 });
    response.cookies.set(HELIXIS_SESSION_COOKIE, issued.cookieValue, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/",
      expires: new Date(issued.session.expiresAt),
      maxAge: Math.max(0, Math.floor((Date.parse(issued.session.expiresAt) - Date.now()) / 1000)),
    });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Pragma", "no-cache");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    if (state && state.length <= 512 && repository) {
      await repository.consume(sha256(state), new Date().toISOString()).catch(() => null);
    }
    return origin ? failed(origin) : NextResponse.json(
      { error: "IDENTITY_PROVIDER_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
