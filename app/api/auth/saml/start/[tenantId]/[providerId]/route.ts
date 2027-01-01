import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { loadOidcInfrastructureConfiguration } from "../../../../../../../lib/server/auth/oidc-runtime-config";
import { createSamlJavaServiceClient } from "../../../../../../../lib/server/auth/saml-java-client";
import {
  SAML_CONTEXT_COOKIE,
  SAML_COOKIE_TTL_SECONDS,
  SAML_INIT_COOKIE,
  signSamlInitiationContext,
} from "../../../../../../../lib/server/auth/saml-context-cookie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}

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

function failed(origin: string, status = 303): NextResponse {
  const response = NextResponse.redirect(
    new URL("/sign-in?authError=unavailable", origin),
    { status },
  );
  clearInitiationCookies(response);
  for (const [name, value] of Object.entries(NO_STORE_HEADERS)) response.headers.set(name, value);
  return response;
}

function validRedirectUri(
  redirectValue: string,
  idpSsoUrlValue: string,
  signedRequestRequired: boolean,
): boolean {
  try {
    const redirect = new URL(redirectValue);
    const idp = new URL(idpSsoUrlValue);
    if (redirect.protocol !== "https:" || redirect.origin !== idp.origin
        || redirect.pathname !== idp.pathname || redirect.username || redirect.password
        || redirect.hash) return false;

    const reserved = new Set(["SAMLRequest", "RelayState", "SigAlg", "Signature"]);
    for (const key of reserved) {
      const baseValues = idp.searchParams.getAll(key);
      if (baseValues.length !== 0) return false;
    }
    const allowedKeys = new Set([...idp.searchParams.keys(), ...reserved]);
    for (const key of new Set(redirect.searchParams.keys())) {
      if (!allowedKeys.has(key)) return false;
    }
    for (const key of new Set(idp.searchParams.keys())) {
      if (JSON.stringify(redirect.searchParams.getAll(key))
          !== JSON.stringify(idp.searchParams.getAll(key))) return false;
    }

    const requests = redirect.searchParams.getAll("SAMLRequest");
    const states = redirect.searchParams.getAll("RelayState");
    const algorithms = redirect.searchParams.getAll("SigAlg");
    const signatures = redirect.searchParams.getAll("Signature");
    if (requests.length !== 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(requests[0])
        || states.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(states[0])) return false;
    if (signedRequestRequired) {
      return algorithms.length === 1
        && algorithms[0] === "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"
        && signatures.length === 1
        && /^[A-Za-z0-9+/]+={0,2}$/.test(signatures[0]);
    }
    return algorithms.length === 0 && signatures.length === 0;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest, route: RouteContext) {
  let origin: string | undefined;
  try {
    const infrastructure = loadOidcInfrastructureConfiguration();
    origin = infrastructure.appOrigin;

    const fetchSite = request.headers.get("sec-fetch-site");
    const fetchMode = request.headers.get("sec-fetch-mode");
    const fetchDestination = request.headers.get("sec-fetch-dest");
    if (!fetchSite || !["same-origin", "none"].includes(fetchSite)
        || fetchMode !== "navigate" || fetchDestination !== "document") return failed(origin);
    const requestOrigin = request.headers.get("origin");
    if (requestOrigin && requestOrigin !== origin) return failed(origin);

    const { tenantId, providerId } = await route.params;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)
        || !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId)) {
      return failed(origin);
    }

    const expectedAcsUrl = new URL(
      "/api/auth/saml/acs/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(providerId),
      origin,
    ).toString();

    const browserCorrelation = randomBytes(32).toString("base64url");
    const client = createSamlJavaServiceClient();
    const provider = await client.getStartContext(tenantId, providerId);

    if (provider.acsUrl !== expectedAcsUrl
        || !Number.isSafeInteger(provider.providerVersion) || provider.providerVersion < 1
        || !Number.isInteger(provider.maxAuthenticationAgeSeconds)
        || provider.maxAuthenticationAgeSeconds < 60 || provider.maxAuthenticationAgeSeconds > 3600) {
      return failed(origin);
    }

    const started = await client.start({
      tenantId,
      providerId,
      providerVersion: provider.providerVersion,
      acsUrl: provider.acsUrl,
      browserCorrelation,
    });

    if (started.providerVersion !== provider.providerVersion
        || started.idpEntityId !== provider.idpEntityId
        || started.idpSsoUrl !== provider.idpSsoUrl
        || started.spEntityId !== provider.spEntityId
        || started.acsUrl !== provider.acsUrl
        || started.maxAuthenticationAgeSeconds !== provider.maxAuthenticationAgeSeconds
        || started.authnRequestsSigned !== provider.authnRequestsSigned
        || !/^_[A-Za-z0-9_-]{43}$/.test(started.authnRequestId)
        || !validRedirectUri(started.redirectUri, provider.idpSsoUrl, provider.authnRequestsSigned)) {
      return failed(origin);
    }

    const issuedAt = Date.now();
    const contextCookie = signSamlInitiationContext({
      tenantId,
      providerId,
      providerVersion: started.providerVersion,
      authnRequestId: started.authnRequestId,
      idpEntityId: started.idpEntityId,
      idpSsoUrl: started.idpSsoUrl,
      spEntityId: started.spEntityId,
      acsUrl: started.acsUrl,
      maxAuthenticationAgeSeconds: started.maxAuthenticationAgeSeconds,
      authnRequestsSigned: started.authnRequestsSigned,
      issuedAt,
      expiresAt: issuedAt + SAML_COOKIE_TTL_SECONDS * 1000,
    });

    const response = NextResponse.redirect(started.redirectUri, { status: 302 });
    response.cookies.set(SAML_INIT_COOKIE, browserCorrelation, {
      httpOnly: true, secure: true, sameSite: "none", path: "/",
      maxAge: SAML_COOKIE_TTL_SECONDS,
    });
    response.cookies.set(SAML_CONTEXT_COOKIE, contextCookie, {
      httpOnly: true, secure: true, sameSite: "none", path: "/",
      maxAge: SAML_COOKIE_TTL_SECONDS,
    });
    for (const [name, value] of Object.entries(NO_STORE_HEADERS)) response.headers.set(name, value);
    return response;
  } catch {
    return origin ? failed(origin) : NextResponse.json(
      { error: "IDENTITY_PROVIDER_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
