const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildOidcProviderCallbackUri,
  parseOidcProviderScopes,
  isValidOidcProviderSecretReference,
  parseMaxAuthenticationAgeSeconds,
} = require("../.test-dist/lib/domain/identity/oidc-provider-onboarding.js");

test("builds a callback URI bound to the exact tenant and provider path", () => {
  assert.equal(
    buildOidcProviderCallbackUri("https://helixis.example.test", "tenant-a", "hospital-entra"),
    "https://helixis.example.test/api/auth/oidc/callback/tenant-a/hospital-entra",
  );
});

test("callback URI construction rejects unsafe origin or path identifiers", () => {
  assert.equal(buildOidcProviderCallbackUri("http://helixis.example.test", "tenant-a", "idp-a"), null);
  assert.equal(buildOidcProviderCallbackUri("https://helixis.example.test/other", "tenant-a", "idp-a"), null);
  assert.equal(buildOidcProviderCallbackUri("https://helixis.example.test", "../other", "idp-a"), null);
  assert.equal(buildOidcProviderCallbackUri("https://helixis.example.test", "tenant-a", "IDP_A"), null);
  assert.equal(buildOidcProviderCallbackUri("http://localhost:3000", "tenant-a", "idp-a"),
    "http://localhost:3000/api/auth/oidc/callback/tenant-a/idp-a");
});

test("normalizes comma-separated scopes without duplicates or blank entries", () => {
  assert.deepEqual(parseOidcProviderScopes("openid, profile, email,openid,, "), ["openid", "profile", "email"]);
});

test("accepts only environment-secret references, never raw credentials", () => {
  assert.equal(isValidOidcProviderSecretReference("env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_ENTRA"), true);
  assert.equal(isValidOidcProviderSecretReference("top-secret-value"), false);
  assert.equal(isValidOidcProviderSecretReference("env:AWS_SECRET_ACCESS_KEY"), false);
  assert.equal(isValidOidcProviderSecretReference("env:HELIXIS_OIDC_PROVIDER_SECRET_"), false);
});

test("bounds max authentication age to the server's supported range", () => {
  assert.equal(parseMaxAuthenticationAgeSeconds("900"), 900);
  assert.equal(parseMaxAuthenticationAgeSeconds("59"), null);
  assert.equal(parseMaxAuthenticationAgeSeconds("86401"), null);
  assert.equal(parseMaxAuthenticationAgeSeconds("1e3"), null);
  assert.equal(parseMaxAuthenticationAgeSeconds(""), null);
});
