import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { startSamlAuthentication } from "../../../../../../../lib/server/auth/saml-protocol-service-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORRELATION_COOKIE = "__Host-helixis-saml-init";

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}

function validScope(tenantId: string, providerId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)
    && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId);
}

function failure(): NextResponse {
  const origin = process.env.HELIXIS_APP_ORIGIN;
  let destination = "/sign-in?authError=unavailable";
  try {
    const parsed = new URL(origin ?? "");
    if (parsed.protocol === "https:" && parsed.pathname === "/" &&
        !parsed.username && !parsed.password && !parsed.search && !parsed.hash) {
      destination = new URL(destination, parsed.origin).toString();
    }
  } catch { /* Use a non-sensitive local error response when origin is not configured. */ }
  const response = destination.startsWith("https:")
    ? NextResponse.redirect(destination, { status: 303 })
    : NextResponse.json({ error: "IDENTITY_PROVIDER_UNAVAILABLE" }, { status: 503 });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { tenantId, providerId } = await context.params;
    if (!validScope(tenantId, providerId)) return failure();

    const browserCorrelationValue = randomBytes(32).toString("base64url");
    const result = await startSamlAuthentication({
      tenantId, providerId, browserCorrelationValue,
    });
    const redirect = new URL(result.redirectUri);
    if (redirect.protocol !== "https:" || !redirect.hostname ||
        redirect.username || redirect.password || redirect.hash ||
        redirect.toString().length > 16384) {
      return failure();
    }

    const response = NextResponse.redirect(redirect, { status: 302 });
    response.cookies.set(CORRELATION_COOKIE, browserCorrelationValue, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/",
      maxAge: 300,
    });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Pragma", "no-cache");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    return failure();
  }
}
