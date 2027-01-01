import { NextRequest, NextResponse } from "next/server";
import {
  consumeSamlHandoff,
  validateSamlResponse,
} from "../../../../../../../lib/server/auth/saml-protocol-service-client";
import { parseVerifiedSamlHandoff } from "../../../../../../../lib/server/auth/saml-handoff-contract";
import { getPostgresAuthRepository } from "../../../../../../../lib/server/auth/postgres-auth-runtime";
import { loadOidcInfrastructureConfiguration } from "../../../../../../../lib/server/auth/oidc-runtime-config";
import { HELIXIS_SESSION_COOKIE } from "../../../../../../../lib/server/auth/require-current-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORRELATION_COOKIE = "__Host-helixis-saml-init";
const MAX_FORM_BYTES = 256 * 1024;

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}

function validScope(tenantId: string, providerId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)
    && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId);
}

function clearCorrelation(response: NextResponse): NextResponse {
  response.cookies.set(CORRELATION_COOKIE, "", {
    httpOnly: true, secure: true, sameSite: "none", path: "/", maxAge: 0,
  });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}

function failed(origin: string): NextResponse {
  return clearCorrelation(
    NextResponse.redirect(new URL("/sign-in?authError=unavailable", origin), { status: 303 }),
  );
}


export async function POST(request: NextRequest, context: RouteContext) {
  let origin: string;
  try {
    const infrastructure = loadOidcInfrastructureConfiguration();
    origin = infrastructure.appOrigin;
    const { tenantId, providerId } = await context.params;
    if (!validScope(tenantId, providerId)) return failed(origin);

    const browserCorrelationValue = request.cookies.get(CORRELATION_COOKIE)?.value;
    if (!browserCorrelationValue || !/^[A-Za-z0-9_-]{43}$/.test(browserCorrelationValue)) {
      return failed(origin);
    }
    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/x-www-form-urlencoded") return failed(origin);
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_FORM_BYTES) return failed(origin);
    if (!request.body) return failed(origin);
    const reader = request.body.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let rawFormBody: Buffer | undefined;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        totalBytes += part.value.byteLength;
        if (totalBytes > MAX_FORM_BYTES) {
          await reader.cancel();
          return failed(origin);
        }
        // Copy stream-owned bytes before retaining or clearing a chunk.
        chunks.push(Buffer.from(part.value));
      }
      if (totalBytes === 0) return failed(origin);
      rawFormBody = Buffer.concat(chunks, totalBytes);
    } finally {
      for (const chunk of chunks) chunk.fill(0);
    }

    if (!rawFormBody) return failed(origin);
    let validated: Awaited<ReturnType<typeof validateSamlResponse>>;
    try {
      validated = await validateSamlResponse({
        tenantId, providerId, browserCorrelationValue, rawFormBody,
      });
    } finally {
      rawFormBody.fill(0);
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(validated.handoffCode)) return failed(origin);

    const consumed = await consumeSamlHandoff({
      tenantId, providerId, providerVersion: validated.providerVersion,
      handoffCode: validated.handoffCode, browserCorrelationValue,
    });
    const expectedAcsUrl = new URL(
      "/api/auth/saml/acs/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(providerId),
      origin,
    ).toString();
    let handoff: ReturnType<typeof parseVerifiedSamlHandoff>;
    try {
      handoff = parseVerifiedSamlHandoff(consumed, {
        tenantId,
        providerId,
        providerVersion: validated.providerVersion,
        acsUrl: expectedAcsUrl,
      });
    } finally {
      // JSON strings cannot be overwritten in place; release the encoded
      // plaintext-envelope reference from the mutable response object.
      consumed.identityEnvelopeJson = "";
    }

    const repository = getPostgresAuthRepository(infrastructure);
    const issued = await repository.createSession(handoff.identity, infrastructure.sessionTtlSeconds);
    const response = NextResponse.redirect(new URL("/dashboard", origin), { status: 303 });
    response.cookies.set(HELIXIS_SESSION_COOKIE, issued.cookieValue, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/",
      expires: new Date(issued.session.expiresAt),
      maxAge: Math.max(0, Math.floor((Date.parse(issued.session.expiresAt) - Date.now()) / 1000)),
    });
    return clearCorrelation(response);
  } catch {
    try {
      const infrastructure = loadOidcInfrastructureConfiguration();
      return failed(infrastructure.appOrigin);
    } catch {
      return clearCorrelation(NextResponse.json(
        { error: "IDENTITY_PROVIDER_UNAVAILABLE" },
        { status: 503 },
      ));
    }
  }
}
