"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");

const root = process.env.HELIXIS_SAML_CROSS_COMPONENT_REPO_ROOT;
if (!root) throw new Error("HELIXIS_SAML_CROSS_COMPONENT_REPO_ROOT is required");

const protocol = require(path.join(
  root,
  ".test-dist",
  "lib",
  "server",
  "auth",
  "saml-protocol-service-client.js",
));
const tenantId = process.env.HELIXIS_SAML_TEST_TENANT;
const providerId = process.env.HELIXIS_SAML_TEST_PROVIDER;
const browserCorrelationValue = process.env.HELIXIS_SAML_TEST_CORRELATION;
const origin = process.env.HELIXIS_APP_ORIGIN;
const CORRELATION_COOKIE = "__Host-helixis-saml-init";
const SESSION_COOKIE = "__Host-helixis_session";

function finish(value) {
  process.stdout.write(JSON.stringify(value) + "\n", () => process.exit(0));
}

async function startRoute() {
  const route = require(path.join(
    root, ".test-dist", "app", "api", "auth", "saml", "start",
    "[tenantId]", "[providerId]", "route.js",
  ));
  const response = await route.GET(
    new Request(origin + "/api/auth/saml/start/" + tenantId + "/" + providerId),
    { params: Promise.resolve({ tenantId, providerId }) },
  );
  assert.equal(response.status, 302);
  const cookie = response.cookies.get(CORRELATION_COOKIE);
  assert.ok(cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie.value));
  const redirectUri = response.headers.get("location");
  assert.ok(redirectUri);
  assert.equal(new URL(redirectUri).protocol, "https:");
  assert.match(response.headers.get("set-cookie") || "", /HttpOnly/i);
  assert.match(response.headers.get("set-cookie") || "", /Secure/i);
  assert.match(response.headers.get("set-cookie") || "", /SameSite=None/i);
  finish({
    status: response.status,
    redirectUri,
    correlationCookieSet: true,
    browserCorrelationValue: cookie.value,
  });
}

async function acsRoute(expectSuccess) {
  const { NextRequest } = require("next/server");
  const route = require(path.join(
    root, ".test-dist", "app", "api", "auth", "saml", "acs",
    "[tenantId]", "[providerId]", "route.js",
  ));
  const authRuntime = require(path.join(
    root, ".test-dist", "lib", "server", "auth", "postgres-auth-runtime.js",
  ));
  const bodyBase64 = process.env.HELIXIS_SAML_TEST_FORM_BODY_BASE64;
  assert.ok(bodyBase64, "SAML POST body is required for ACS route integration");
  const body = Buffer.from(bodyBase64, "base64").toString("utf8");
  const request = new NextRequest(
    origin + "/api/auth/saml/acs/" + tenantId + "/" + providerId,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: CORRELATION_COOKIE + "=" + browserCorrelationValue,
      },
      body,
    },
  );
  const response = await route.POST(
    request,
    { params: Promise.resolve({ tenantId, providerId }) },
  );
  assert.equal(response.status, 303);
  const sessionCookie = response.cookies.get(SESSION_COOKIE);
  const sessionCreated = Boolean(sessionCookie && /^[A-Za-z0-9_-]{43}$/.test(sessionCookie.value));
  const correlationCookie = response.cookies.get(CORRELATION_COOKIE);
  const correlationCookieCleared = Boolean(
    correlationCookie && correlationCookie.value === "" && correlationCookie.maxAge === 0,
  );

  if (expectSuccess) {
    assert.equal(new URL(response.headers.get("location")).pathname, "/dashboard");
    assert.ok(sessionCreated, "valid ACS response must issue the existing opaque Helixis session cookie");
    assert.ok(correlationCookieCleared, "ACS must clear the browser-correlation cookie");
    const rawSession = await authRuntime.getPostgresAuthRepository().resolveSession(sessionCookie.value);
    assert.ok(rawSession, "the opaque cookie must resolve through the real PostgreSQL session repository");
    const principal = rawSession.principal;
    assert.equal(typeof principal.issuer, "string");
    assert.equal(typeof principal.subject, "string");
    assert.equal(typeof principal.displayName, "string");
    assert.equal(typeof principal.authenticatedAt, "string");
    assert.equal(typeof principal.expiresAt, "string");
    const authorizationClaimsPresent = [
      "groups", "roles", "permissions", "membership", "tenantMembership",
      "facilityIds", "capabilities",
    ].some((key) => Object.prototype.hasOwnProperty.call(principal, key));
    assert.equal(authorizationClaimsPresent, false);
    const setCookie = response.headers.get("set-cookie") || "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Lax/i);
    finish({
      status: response.status,
      location: response.headers.get("location"),
      sessionCreated: true,
      sessionCookieHttpOnly: /HttpOnly/i.test(setCookie),
      sessionCookieSecure: /Secure/i.test(setCookie),
      sessionCookieSameSiteLax: /SameSite=Lax/i.test(setCookie),
      correlationCookieCleared,
      session: {
        issuer: principal.issuer,
        subject: principal.subject,
        displayName: principal.displayName,
        authenticatedAt: principal.authenticatedAt,
        expiresAt: principal.expiresAt,
        authorizationClaimsPresent,
      },
    });
    return;
  }

  assert.equal(sessionCreated, false, "rejected ACS callback must not issue a session cookie");
  assert.notEqual(new URL(response.headers.get("location")).pathname, "/dashboard");
  finish({
    status: response.status,
    location: response.headers.get("location"),
    sessionCreated: false,
    correlationCookieCleared,
  });
}

async function main() {
  const mode = process.argv[2];
  if (!tenantId || !providerId) {
    throw new Error("Cross-component SAML tenant/provider fixture is incomplete");
  }

  if (mode === "wrong-workload") {
    if (!browserCorrelationValue) throw new Error("Cross-component SAML correlation fixture is incomplete");
    await assert.rejects(
      () => protocol.startSamlAuthentication({ tenantId, providerId, browserCorrelationValue }),
      protocol.SamlProtocolServiceError,
    );
    finish({ rejected: true });
    return;
  }

  if (mode === "start-route") {
    if (!origin) throw new Error("HELIXIS_APP_ORIGIN is required");
    await startRoute();
    return;
  }

  if (mode === "acs-route") {
    if (!origin || !browserCorrelationValue) {
      throw new Error("ACS route origin/correlation fixture is incomplete");
    }
    await acsRoute(process.env.HELIXIS_SAML_EXPECT_ACS_SUCCESS === "true");
    return;
  }

  throw new Error("Unknown cross-component bridge mode");
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error), () => process.exit(1));
});
