import { NextRequest, NextResponse } from "next/server";
import type { VerifiedIdentity } from "../../../../../../../lib/server/auth/contracts";
import { loadOidcInfrastructureConfiguration } from "../../../../../../../lib/server/auth/oidc-runtime-config";
import { getPostgresAuthRepository } from "../../../../../../../lib/server/auth/postgres-auth-runtime";
import { HELIXIS_SESSION_COOKIE } from "../../../../../../../lib/server/auth/require-current-session";
import { createSamlJavaServiceClient } from "../../../../../../../lib/server/auth/saml-java-client";
import {
  SAML_CONTEXT_COOKIE,
  SAML_INIT_COOKIE,
  verifySamlInitiationContext,
} from "../../../../../../../lib/server/auth/saml-context-cookie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}

const MAX_FORM_BODY_BYTES = 262144;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function clearInitiationCookies(response: NextResponse): void {
  for (const name of [SAML_INIT_COOKIE, SAML_CONTEXT_COOKIE]) {
    response.cookies.set(name, "", {
      httpOnly: true, secure: true, sameSite: "none", path: "/", maxAge: 0,
    });
  }
}

function failed(origin: string): NextResponse {
  const response = NextResponse.redirect(
    new URL("/sign-in?authError=unavailable", origin),
    { status: 303 },
  );
  clearInitiationCookies(response);
  for (const [name, value] of Object.entries(NO_STORE_HEADERS)) response.headers.set(name, value);
  return response;
}

async function readBoundedFormBody(request: NextRequest): Promise<Buffer> {
  const contentType = request.headers.get("content-type");
  if (!contentType) throw new Error("SAML_FORM_CONTENT_TYPE_INVALID");
  const parts = contentType.split(";", 2);
  if (parts[0].trim().toLowerCase() !== "application/x-www-form-urlencoded"
      || (parts[1] && !/^\s*charset\s*=\s*utf-8\s*$/i.test(parts[1]))) {
    throw new Error("SAML_FORM_CONTENT_TYPE_INVALID");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_FORM_BODY_BYTES) throw new Error("SAML_FORM_BODY_TOO_LARGE");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("SAML_FORM_BODY_MISSING");

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FORM_BODY_BYTES) {
        await reader.cancel();
        throw new Error("SAML_FORM_BODY_TOO_LARGE");
      }
      chunks.push(Buffer.from(value));
    }
    if (total === 0) throw new Error("SAML_FORM_BODY_MISSING");
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
    for (const chunk of chunks) chunk.fill(0);
  }
}

function isCanonicalNameIdSubject(subject: string): boolean {
  if (subject.length > 512 || !subject.startsWith("saml-nameid-v1:")) return false;
  const encoded = subject.slice("saml-nameid-v1:".length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return false;
  try {
    const bytes = Buffer.from(encoded, "base64url");
    if (bytes.length < 24 || bytes.toString("base64url") !== encoded) return false;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const fields: string[] = [];
    let offset = 0;
    for (let i = 0; i < 6; i++) {
      if (offset + 4 > bytes.length) return false;
      const length = bytes.readInt32BE(offset);
      offset += 4;
      if (length < 0 || length > 512 || offset + length > bytes.length) return false;
      fields.push(decoder.decode(bytes.subarray(offset, offset + length)));
      offset += length;
    }
    return offset === bytes.length
      && fields[0] === "saml-nameid-v1"
      && [
        "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent",
        "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified",
      ].includes(fields[1])
      && fields[5].length > 0;
  } catch {
    return false;
  }
}

function validatedIdentity(
  value: unknown,
  context: NonNullable<ReturnType<typeof verifySamlInitiationContext>>,
  now: number,
): VerifiedIdentity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const envelope = value as Record<string, unknown>;
  const envelopeKeys = [
    "schemaVersion", "tenantId", "providerId", "providerVersion",
    "authnRequestId", "spEntityId", "acsUrl", "identity",
  ].sort();
  if (Object.keys(envelope).sort().join("|") !== envelopeKeys.join("|")
      || envelope.schemaVersion !== 1
      || envelope.tenantId !== context.tenantId
      || envelope.providerId !== context.providerId
      || envelope.providerVersion !== context.providerVersion
      || envelope.authnRequestId !== context.authnRequestId
      || envelope.spEntityId !== context.spEntityId
      || envelope.acsUrl !== context.acsUrl) return null;

  if (!envelope.identity || typeof envelope.identity !== "object" || Array.isArray(envelope.identity)) return null;
  const identity = envelope.identity as Record<string, unknown>;
  const identityKeys = ["issuer", "subject", "displayName", "authenticatedAt", "expiresAt"].sort();
  if (Object.keys(identity).sort().join("|") !== identityKeys.join("|")) return null;
  if (identity.issuer !== context.idpEntityId
      || typeof identity.subject !== "string" || !isCanonicalNameIdSubject(identity.subject)
      || identity.displayName !== "Federated user"
      || typeof identity.authenticatedAt !== "string"
      || typeof identity.expiresAt !== "string") return null;

  const authenticatedAt = Date.parse(identity.authenticatedAt);
  const expiresAt = Date.parse(identity.expiresAt);
  if (!Number.isFinite(authenticatedAt) || !Number.isFinite(expiresAt)
      || authenticatedAt > now + 120000
      || authenticatedAt < now - context.maxAuthenticationAgeSeconds * 1000 - 120000
      || expiresAt <= now
      || expiresAt > authenticatedAt + context.maxAuthenticationAgeSeconds * 1000 + 1000) {
    return null;
  }

  return {
    issuer: identity.issuer,
    subject: identity.subject,
    displayName: identity.displayName,
    authenticatedAt: identity.authenticatedAt,
    expiresAt: identity.expiresAt,
  };
}

export async function POST(request: NextRequest, route: RouteContext) {
  let origin: string | undefined;
  let rawFormBody: Buffer | undefined;
  let handoffEnvelope: Buffer | undefined;
  try {
    const infrastructure = loadOidcInfrastructureConfiguration();
    origin = infrastructure.appOrigin;
    const { tenantId, providerId } = await route.params;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)
        || !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId)
        || new URL(request.url).origin !== origin) {
      return failed(origin);
    }

    const browserCorrelation = request.cookies.get(SAML_INIT_COOKIE)?.value;
    const contextCookie = request.cookies.get(SAML_CONTEXT_COOKIE)?.value;
    if (!browserCorrelation || !/^[A-Za-z0-9_-]{43}$/.test(browserCorrelation)) return failed(origin);
    const context = verifySamlInitiationContext(contextCookie);
    if (!context || context.tenantId !== tenantId || context.providerId !== providerId) return failed(origin);

    const expectedAcsUrl = new URL(
      "/api/auth/saml/acs/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(providerId),
      origin,
    ).toString();
    if (context.acsUrl !== expectedAcsUrl) return failed(origin);

    rawFormBody = await readBoundedFormBody(request);
    const client = createSamlJavaServiceClient();
    const validation = await client.validateResponse({
      tenantId, providerId, browserCorrelation, rawFormBody,
    });
    if (!/^[A-Za-z0-9_-]{43}$/.test(validation.oneTimeHandoffCode)
        || validation.providerVersion !== context.providerVersion) {
      return failed(origin);
    }

    handoffEnvelope = await client.consumeHandoff({
      expectedTenantId: tenantId,
      expectedProviderId: providerId,
      expectedProviderVersion: context.providerVersion,
      code: validation.oneTimeHandoffCode,
      browserCorrelation,
    });

    let parsedEnvelope: unknown;
    try {
      parsedEnvelope = JSON.parse(handoffEnvelope.toString("utf8")) as unknown;
    } finally {
      handoffEnvelope.fill(0);
      handoffEnvelope = undefined;
    }

    const principal = validatedIdentity(parsedEnvelope, context, Date.now());
    if (!principal) return failed(origin);

    const repository = getPostgresAuthRepository(infrastructure);
    const issued = await repository.createSession(principal, infrastructure.sessionTtlSeconds);
    const response = NextResponse.redirect(new URL("/dashboard", origin), { status: 303 });
    response.cookies.set(HELIXIS_SESSION_COOKIE, issued.cookieValue, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      expires: new Date(issued.session.expiresAt),
      maxAge: Math.max(0, Math.floor((Date.parse(issued.session.expiresAt) - Date.now()) / 1000)),
    });
    clearInitiationCookies(response);
    for (const [name, value] of Object.entries(NO_STORE_HEADERS)) response.headers.set(name, value);
    return response;
  } catch {
    return origin ? failed(origin) : NextResponse.json(
      { error: "IDENTITY_PROVIDER_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  } finally {
    rawFormBody?.fill(0);
    handoffEnvelope?.fill(0);
  }
}
