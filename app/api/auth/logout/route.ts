import { NextRequest, NextResponse } from "next/server";
import { getPostgresAuthRepository } from "../../../../lib/server/auth/postgres-auth-runtime";
import { loadOidcInfrastructureConfiguration } from "../../../../lib/server/auth/oidc-runtime-config";
import { HELIXIS_SESSION_COOKIE } from "../../../../lib/server/auth/require-current-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let infrastructure: ReturnType<typeof loadOidcInfrastructureConfiguration>;
  try {
    infrastructure = loadOidcInfrastructureConfiguration();
  } catch {
    const unavailable = NextResponse.json({ error: "AUTH_CONFIGURATION_UNAVAILABLE" }, { status: 503 });
    unavailable.cookies.set(HELIXIS_SESSION_COOKIE, "", {
      httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0, expires: new Date(0),
    });
    return unavailable;
  }
  const origin = infrastructure.appOrigin;
  if (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "REQUEST_ORIGIN_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const token = request.cookies.get(HELIXIS_SESSION_COOKIE)?.value;
    if (token) {
      const repository = getPostgresAuthRepository(infrastructure);
      const session = await repository.resolveSession(token);
      if (session) await repository.revokeSession(session.sessionRef);
    }
  } catch {
    // Clear the browser credential even if the session store is unavailable.
  }
  const response = NextResponse.redirect(new URL("/sign-in", origin), { status: 303 });
  response.cookies.set(HELIXIS_SESSION_COOKIE, "", {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0,
    expires: new Date(0),
  });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
