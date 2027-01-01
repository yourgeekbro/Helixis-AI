import { NextRequest, NextResponse } from "next/server";
import {
  consumeSamlHandoff,
  validateSamlResponse,
} from "../../../../../../../lib/server/auth/saml-protocol-service-client";
import type { VerifiedIdentity } from "../../../../../../../lib/server/auth/contracts";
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

function parseIdentityEnvelope(encoded: string): {
  tenantId: string; providerId: string; providerVersion: number;
  spEntityId: string; acsUrl: string; identity: VerifiedIdentity;
} {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 24 * 1024) {
    throw new Error("SAML_HANDOFF_INVALID");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.length > 16 * 1024) throw new Error("SAML_HANDOFF_INVALID");
  const value = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
  const identity = value.identity as Record<string, unknown> | undefined;
  const requiredText = (item: unknown): item is string =>
    typeof item === "string" && item.length > 0 && item.length <= 2048;
  if (value.schemaVersion !== 1 || !requiredText(value.tenantId) ||
      !requiredText(value.providerId) || !Number.isSafeInteger(value.providerVersion) ||
      !requiredText(value.spEntityId) || !requiredText(value.acsUrl) ||
      !identity || !requiredText(identity.issuer) || !requiredText(identity.subject) ||
      !requiredText(identity.displayName) || !requiredText(identity.authenticatedAt) ||
      !requiredText(identity.expiresAt) ||
      (identity.assuranceLevel !== undefined && !requiredText(identity.assuranceLevel))) {
    throw new Error("SAML_HANDOFF_INVALID");
  }
  const tenantId = value.tenantId as string;
  const providerId = value.providerId as string;
  const providerVersion = value.providerVersion as number;
  const spEntityId = value.spEntityId as string;
  const acsUrl = value.acsUrl as string;
  const issuer = identity.issuer as string;
  const subject = identity.subject as string;
  const displayName = identity.displayName as string;
  const authenticatedAtText = identity.authenticatedAt as string;
  const expiresAtText = identity.expiresAt as string;
  const authenticatedAt = Date.parse(authenticatedAtText);
  const expiresAt = Date.parse(expiresAtText);
  const now = Date.now();
  if (!Number.isFinite(authenticatedAt) || !Number.isFinite(expiresAt) ||
      authenticatedAt > now + 60_000 || expiresAt <= now || expiresAt <= authenticatedAt) {
    throw new Error("SAML_HANDOFF_INVALID");
  }
  return {
    tenantId,
    providerId,
    providerVersion,
    spEntityId,
    acsUrl,
    identity: {
      issuer,
      subject,
      displayName,
      authenticatedAt: new Date(authenticatedAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      ...(typeof identity.assuranceLevel === "string"
        ? { assuranceLevel: identity.assuranceLevel } : {}),
    },
  };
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
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > MAX_FORM_BYTES) {
        await reader.cancel();
        return failed(origin);
      }
      chunks.push(part.value);
    }
    if (totalBytes === 0) return failed(origin);
    const rawFormBody = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), totalBytes);

    const validated = await validateSamlResponse({
      tenantId, providerId, browserCorrelationValue, rawFormBody,
    });
    if (!/^[A-Za-z0-9_-]{43}$/.test(validated.handoffCode)) return failed(origin);

    const consumed = await consumeSamlHandoff({
      tenantId, providerId, providerVersion: validated.providerVersion,
      handoffCode: validated.handoffCode, browserCorrelationValue,
    });
    const envelope = parseIdentityEnvelope(consumed.identityEnvelopeJson);
    const expectedAcsUrl = new URL(
      "/api/auth/saml/acs/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(providerId),
      origin,
    ).toString();
    if (consumed.tenantId !== tenantId || consumed.providerId !== providerId ||
        consumed.providerVersion !== validated.providerVersion ||
        consumed.providerVersion !== envelope.providerVersion ||
        !/^_[A-Za-z0-9_-]{43}$/.test(consumed.authnRequestId) ||
        consumed.spEntityId !== envelope.spEntityId || consumed.acsUrl !== envelope.acsUrl ||
        envelope.acsUrl !== expectedAcsUrl ||
        envelope.tenantId !== tenantId || envelope.providerId !== providerId) {
      return failed(origin);
    }

    const repository = getPostgresAuthRepository(infrastructure);
    const issued = await repository.createSession(envelope.identity, infrastructure.sessionTtlSeconds);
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
