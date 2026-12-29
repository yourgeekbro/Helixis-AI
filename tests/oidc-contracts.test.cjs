const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateOidcClientConfiguration,
} = require("../.test-dist/lib/server/auth/oidc-contracts.js");

const validConfiguration = {
  issuerUrl: "https://identity.example.test/tenant",
  clientId: "helixis-web",
  redirectUri: "https://helixis.example.test/api/auth/oidc/callback",
  scopes: ["openid"],
  allowedSigningAlgorithms: ["RS256"],
  maxAuthenticationAgeSeconds: 900,
};

test("accepts a minimal HTTPS OIDC configuration with an explicit asymmetric algorithm", () => {
  assert.deepEqual(validateOidcClientConfiguration(validConfiguration), []);
});

test("rejects insecure or malformed issuer and callback URLs", () => {
  const issues = validateOidcClientConfiguration({
    ...validConfiguration,
    issuerUrl: "http://identity.example.test",
    redirectUri: "javascript:alert(1)",
  });
  assert.ok(issues.includes("ISSUER_URL_MUST_USE_HTTPS"));
  assert.ok(issues.includes("REDIRECT_URI_MUST_USE_HTTPS"));
});

test("requires a client ID and the OIDC openid scope", () => {
  const issues = validateOidcClientConfiguration({
    ...validConfiguration,
    clientId: " ",
    scopes: ["profile"],
  });
  assert.ok(issues.includes("CLIENT_ID_REQUIRED"));
  assert.ok(issues.includes("OPENID_SCOPE_REQUIRED"));
});

test("rejects malformed scopes and unsupported signing algorithms", () => {
  const issues = validateOidcClientConfiguration({
    ...validConfiguration,
    scopes: ["openid profile", ""],
    allowedSigningAlgorithms: ["none", "HS256"],
  });
  assert.ok(issues.includes("SCOPE_INVALID"));
  assert.ok(issues.includes("SIGNING_ALGORITHM_UNSUPPORTED"));
});

test("requires a positive finite authentication age and at least one signing algorithm", () => {
  const issues = validateOidcClientConfiguration({
    ...validConfiguration,
    maxAuthenticationAgeSeconds: 0,
    allowedSigningAlgorithms: [],
  });
  assert.ok(issues.includes("AUTHENTICATION_AGE_INVALID"));
  assert.ok(issues.includes("SIGNING_ALGORITHM_REQUIRED"));
});

test("rejects URL credentials and fragments", () => {
  const issues = validateOidcClientConfiguration({
    ...validConfiguration,
    issuerUrl: "https://user:password@identity.example.test/tenant",
    redirectUri: "https://helixis.example.test/callback#fragment",
  });
  assert.ok(issues.includes("ISSUER_URL_MUST_USE_HTTPS"));
  assert.ok(issues.includes("REDIRECT_URI_MUST_USE_HTTPS"));
});
