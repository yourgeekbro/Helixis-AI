const test = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");

const protocol = require("../.test-dist/lib/server/auth/saml-protocol-service-client.js");
const oidcRuntime = require("../.test-dist/lib/server/auth/oidc-runtime-config.js");
const postgresRuntime = require("../.test-dist/lib/server/auth/postgres-auth-runtime.js");
const startRoute = require("../.test-dist/app/api/auth/saml/start/[tenantId]/[providerId]/route.js");
const acsRoute = require("../.test-dist/app/api/auth/saml/acs/[tenantId]/[providerId]/route.js");

const TENANT = "tenant-a";
const PROVIDER = "hospital-a-entra";
const PROVIDER_VERSION = 5;
const ORIGIN = "https://helixis.example.test";
const CORRELATION_COOKIE = "__Host-helixis-saml-init";
const CORRELATION = "C".repeat(43);
const HANDOFF_CODE = "H".repeat(43);
const SP_ENTITY_ID = ORIGIN + "/saml/sp";
const ACS_URL = ORIGIN + "/api/auth/saml/acs/" + TENANT + "/" + PROVIDER;

function replace(target, key, value) {
  const original = target[key];
  target[key] = value;
  return () => { target[key] = original; };
}

function validConsumed(options = {}) {
  const now = Date.now();
  const inner = {
    schemaVersion: 1,
    tenantId: TENANT,
    providerId: PROVIDER,
    providerVersion: PROVIDER_VERSION,
    spEntityId: SP_ENTITY_ID,
    acsUrl: ACS_URL,
    identity: {
      issuer: "https://identity.example.test/tenant-a",
      subject: "saml-nameid-v1:synthetic_subject_1",
      displayName: "Synthetic Federated User",
      authenticatedAt: new Date(now - 60_000).toISOString(),
      expiresAt: new Date(now + 10 * 60_000).toISOString(),
    },
  };
  Object.assign(inner, options.inner || {});
  if (options.identity) Object.assign(inner.identity, options.identity);
  const encoded = options.encodedEnvelope === undefined
    ? Buffer.from(JSON.stringify(inner), "utf8").toString("base64")
    : options.encodedEnvelope;
  return {
    tenantId: TENANT,
    providerId: PROVIDER,
    providerVersion: PROVIDER_VERSION,
    authnRequestId: "_" + "A".repeat(43),
    spEntityId: SP_ENTITY_ID,
    acsUrl: ACS_URL,
    identityEnvelopeJson: encoded,
    ...(options.outer || {}),
  };
}

function makeAcsRequest(options = {}) {
  const headers = new Headers({
    "content-type": options.contentType || "application/x-www-form-urlencoded",
  });
  if (options.cookie !== null) {
    headers.set("cookie", CORRELATION_COOKIE + "=" + (options.cookie || CORRELATION));
  }
  if (options.contentLength !== undefined) {
    headers.set("content-length", String(options.contentLength));
  }
  return new NextRequest(
    ORIGIN + "/api/auth/saml/acs/" + (options.tenantId || TENANT) + "/" + (options.providerId || PROVIDER),
    {
      method: "POST",
      headers,
      body: options.body === undefined ? "SAMLResponse=synthetic" : options.body,
    },
  );
}

function makeAcsRequestFromStreamChunk(chunk) {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(chunk);
      controller.close();
    },
  });
  return new NextRequest(
    ORIGIN + "/api/auth/saml/acs/" + TENANT + "/" + PROVIDER,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: CORRELATION_COOKIE + "=" + CORRELATION,
      },
      body,
      duplex: "half",
    },
  );
}

function context(tenantId = TENANT, providerId = PROVIDER) {
  return { params: Promise.resolve({ tenantId, providerId }) };
}

function installAcsStubs(options = {}) {
  const calls = [];
  const infrastructure = {
    appOrigin: ORIGIN,
    sessionTtlSeconds: 3600,
    databaseUrl: "postgresql://synthetic:synthetic@localhost/unused",
    transactionEncryptionKey: "0".repeat(64),
    transactionTtlSeconds: 300,
    acceptedMfaAmrValues: [],
  };
  const restore = [
    replace(oidcRuntime, "loadOidcInfrastructureConfiguration", () => infrastructure),
    replace(protocol, "validateSamlResponse", async (input) => {
      calls.push({
        stage: "validate",
        input,
        rawFormBodyAtInvocation: Buffer.isBuffer(input.rawFormBody)
          ? Buffer.from(input.rawFormBody) : undefined,
      });
      if (options.validateError) throw options.validateError;
      return options.validationResult || {
        handoffCode: HANDOFF_CODE,
        providerVersion: PROVIDER_VERSION,
      };
    }),
    replace(protocol, "consumeSamlHandoff", async (input) => {
      calls.push({ stage: "consume", input });
      if (options.consumeError) throw options.consumeError;
      return options.consumed || validConsumed();
    }),
    replace(postgresRuntime, "getPostgresAuthRepository", () => ({
      async createSession(identity, ttl) {
        calls.push({ stage: "session", identity, ttl });
        if (options.sessionError) throw options.sessionError;
        return {
          cookieValue: "S".repeat(43),
          session: { expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() },
        };
      },
    })),
  ];
  return { consumedValue: options.consumed || null, calls, restore: () => restore.reverse().forEach((fn) => fn()) };
}

test("SAML initiation calls the protocol service and sets a short-lived host-only correlation cookie", async () => {
  const calls = [];
  const restore = replace(protocol, "startSamlAuthentication", async (input) => {
    calls.push(input);
    return {
      redirectUri: "https://idp.example.test/sso?SAMLRequest=synthetic",
      requestId: "_" + "A".repeat(43),
      providerVersion: PROVIDER_VERSION,
    };
  });
  try {
    const response = await startRoute.GET(
      new Request(ORIGIN + "/api/auth/saml/start/" + TENANT + "/" + PROVIDER),
      context(),
    );
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"),
      "https://idp.example.test/sso?SAMLRequest=synthetic");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].tenantId, TENANT);
    assert.equal(calls[0].providerId, PROVIDER);
    assert.match(calls[0].browserCorrelationValue, /^[A-Za-z0-9_-]{43}$/);
    const cookie = response.cookies.get(CORRELATION_COOKIE);
    assert.equal(cookie.value, calls[0].browserCorrelationValue);
    const setCookie = response.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=None/i);
    assert.match(setCookie, /Path=\//i);
    assert.match(setCookie, /Max-Age=300/i);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  } finally {
    restore();
  }
});

test("SAML initiation rejects an invalid tenant/provider route scope before protocol-service invocation", async () => {
  let calls = 0;
  const restore = replace(protocol, "startSamlAuthentication", async () => {
    calls += 1;
    throw new Error("must not be called");
  });
  const previousOrigin = process.env.HELIXIS_APP_ORIGIN;
  process.env.HELIXIS_APP_ORIGIN = ORIGIN;
  try {
    const response = await startRoute.GET(
      new Request(ORIGIN + "/api/auth/saml/start/invalid/INVALID"),
      context("invalid", "INVALID"),
    );
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")).pathname, "/sign-in");
    assert.equal(calls, 0);
    assert.equal(response.cookies.get(CORRELATION_COOKIE), undefined);
  } finally {
    restore();
    if (previousOrigin === undefined) delete process.env.HELIXIS_APP_ORIGIN;
    else process.env.HELIXIS_APP_ORIGIN = previousOrigin;
  }
});

test("ACS validates, consumes once, validates the bound handoff, then creates only the existing Helixis session", async () => {
  const consumedValue = validConsumed();
  const harness = installAcsStubs({ consumed: consumedValue });
  try {
    const response = await acsRoute.POST(makeAcsRequest(), context());
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), ORIGIN + "/dashboard");
    assert.equal(consumedValue.identityEnvelopeJson, "",
      "ACS must release the encoded envelope reference after successful parsing");
    assert.deepEqual(harness.calls.map((call) => call.stage), ["validate", "consume", "session"]);
    assert.deepEqual({
      tenantId: harness.calls[0].input.tenantId,
      providerId: harness.calls[0].input.providerId,
      browserCorrelationValue: harness.calls[0].input.browserCorrelationValue,
    }, {
      tenantId: TENANT,
      providerId: PROVIDER,
      browserCorrelationValue: CORRELATION,
    });
    assert.deepEqual(harness.calls[0].rawFormBodyAtInvocation,
      Buffer.from("SAMLResponse=synthetic", "utf8"));
    assert.deepEqual(harness.calls[0].input.rawFormBody,
      Buffer.alloc(Buffer.byteLength("SAMLResponse=synthetic", "utf8")),
      "ACS must clear its owned raw SAML POST buffer after forwarding");
    assert.deepEqual(harness.calls[1].input, {
      tenantId: TENANT,
      providerId: PROVIDER,
      providerVersion: PROVIDER_VERSION,
      handoffCode: HANDOFF_CODE,
      browserCorrelationValue: CORRELATION,
    });
    const sessionCall = harness.calls[2];
    assert.equal(sessionCall.ttl, 3600);
    assert.deepEqual(Object.keys(sessionCall.identity).sort(), [
      "authenticatedAt", "displayName", "expiresAt", "issuer", "subject",
    ]);
    assert.equal(sessionCall.identity.subject, "saml-nameid-v1:synthetic_subject_1");
    assert.equal("roles" in sessionCall.identity, false);
    assert.equal("groups" in sessionCall.identity, false);
    assert.equal("permissions" in sessionCall.identity, false);
    const cookie = response.headers.get("set-cookie");
    assert.match(cookie, /__Host-helixis_session=S{43}/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /__Host-helixis-saml-init=;/);
    assert.match(cookie, /Max-Age=0/i);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  } finally {
    harness.restore();
  }
});

test("ACS rejects absent or malformed browser correlation before validating a SAML response", async () => {
  for (const cookie of [null, "short", "invalid/value"]) {
    const harness = installAcsStubs();
    try {
      const response = await acsRoute.POST(makeAcsRequest({ cookie }), context());
      assert.equal(response.status, 303);
      assert.equal(harness.calls.length, 0);
    } finally {
      harness.restore();
    }
  }
});

test("ACS rejects invalid content type and oversized requests before protocol processing", async () => {
  for (const options of [
    { contentType: "application/json" },
    { contentLength: 256 * 1024 + 1 },
    { body: "x".repeat(256 * 1024 + 1) },
  ]) {
    const harness = installAcsStubs();
    try {
      const response = await acsRoute.POST(makeAcsRequest(options), context());
      assert.equal(response.status, 303);
      assert.equal(harness.calls.length, 0);
    } finally {
      harness.restore();
    }
  }
});

test("ACS does not create a session when the protocol service rejects an expired or invalid transaction", async () => {
  const harness = installAcsStubs({ validateError: new Error("synthetic expired transaction") });
  try {
    const response = await acsRoute.POST(makeAcsRequest(), context());
    assert.equal(response.status, 303);
    assert.deepEqual(harness.calls.map((call) => call.stage), ["validate"]);
    assert.deepEqual(harness.calls[0].input.rawFormBody,
      Buffer.alloc(Buffer.byteLength("SAMLResponse=synthetic", "utf8")),
      "ACS must clear its raw SAML POST buffer when the mTLS validation call fails");
  } finally {
    harness.restore();
  }
});

test("ACS does not create a session when validation returns a malformed handoff code", async () => {
  const harness = installAcsStubs({
    validationResult: { handoffCode: "not-a-one-time-code", providerVersion: PROVIDER_VERSION },
  });
  try {
    const response = await acsRoute.POST(makeAcsRequest(), context());
    assert.equal(response.status, 303);
    assert.deepEqual(harness.calls.map((call) => call.stage), ["validate"]);
  } finally {
    harness.restore();
  }
});

test("ACS rejects cross-tenant and cross-provider handoffs without creating a session", async () => {
  for (const routeScope of [
    { tenantId: "tenant-b", providerId: PROVIDER },
    { tenantId: TENANT, providerId: "another-provider" },
  ]) {
    const harness = installAcsStubs();
    try {
      const response = await acsRoute.POST(
        makeAcsRequest(routeScope),
        context(routeScope.tenantId, routeScope.providerId),
      );
      assert.equal(response.status, 303);
      assert.deepEqual(harness.calls.map((call) => call.stage), ["validate", "consume"]);
      assert.equal(harness.calls[0].input.tenantId, routeScope.tenantId);
      assert.equal(harness.calls[0].input.providerId, routeScope.providerId);
      assert.equal(harness.calls[1].input.tenantId, routeScope.tenantId);
      assert.equal(harness.calls[1].input.providerId, routeScope.providerId);
    } finally {
      harness.restore();
    }
  }
});

test("ACS rejects mismatched or malformed consumed handoffs before session creation", async () => {
  const invalidHandoffs = [
    validConsumed({ outer: { providerVersion: PROVIDER_VERSION - 1 } }),
    validConsumed({ outer: { tenantId: "tenant-b" } }),
    validConsumed({ inner: { providerId: "another-provider" } }),
    validConsumed({ inner: { acsUrl: "https://attacker.example.test/acs" } }),
    validConsumed({ encodedEnvelope: "not-canonical-base64!" }),
  ];
  for (const consumed of invalidHandoffs) {
    const harness = installAcsStubs({ consumed });
    try {
      const response = await acsRoute.POST(makeAcsRequest(), context());
      assert.equal(response.status, 303);
      assert.equal(consumed.identityEnvelopeJson, "",
        "ACS must release the encoded envelope reference when parsing rejects it");
      assert.deepEqual(harness.calls.map((call) => call.stage), ["validate", "consume"]);
    } finally {
      harness.restore();
    }
  }
});

test("ACS fails closed when one-time handoff consumption or existing session creation is unavailable", async () => {
  const consumeFailure = installAcsStubs({ consumeError: new Error("synthetic consume unavailable") });
  try {
    const response = await acsRoute.POST(makeAcsRequest(), context());
    assert.equal(response.status, 303);
    assert.deepEqual(consumeFailure.calls.map((call) => call.stage), ["validate", "consume"]);
  } finally {
    consumeFailure.restore();
  }

  const sessionFailure = installAcsStubs({ sessionError: new Error("synthetic database unavailable") });
  try {
    const response = await acsRoute.POST(makeAcsRequest(), context());
    assert.equal(response.status, 303);
    assert.deepEqual(sessionFailure.calls.map((call) => call.stage), ["validate", "consume", "session"]);
    assert.doesNotMatch(response.headers.get("set-cookie") || "", /__Host-helixis_session=/);
  } finally {
    sessionFailure.restore();
  }
});

test("ACS copies Fetch stream chunks before clearing its own request buffers", async () => {
  const sourceChunk = Buffer.from("SAMLResponse=synthetic", "utf8");
  const originalSourceChunk = Buffer.from(sourceChunk);
  const harness = installAcsStubs();
  try {
    const response = await acsRoute.POST(
      makeAcsRequestFromStreamChunk(sourceChunk),
      context(),
    );
    assert.equal(response.status, 303);
    assert.deepEqual(sourceChunk, originalSourceChunk,
      "ACS must not mutate the Fetch stream producer's chunk");
    assert.deepEqual(harness.calls[0].rawFormBodyAtInvocation, originalSourceChunk,
      "the protocol client must receive the exact stream bytes");
    assert.deepEqual(harness.calls[0].input.rawFormBody,
      Buffer.alloc(originalSourceChunk.length),
      "ACS must clear its own assembled request Buffer after forwarding");
  } finally {
    harness.restore();
  }
});
