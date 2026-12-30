const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assessOidcServerMetadata,
} = require("../.test-dist/lib/server/auth/oidc-provider.js");

const configuration = (overrides = {}) => ({
  issuerUrl: "https://id.example.test/tenant-a",
  clientAuthentication: "client_secret_basic",
  allowedSigningAlgorithms: ["RS256"],
  ...overrides,
});

const metadata = (overrides = {}) => ({
  issuer: "https://id.example.test/tenant-a",
  authorization_endpoint: "https://id.example.test/authorize",
  token_endpoint: "https://id.example.test/token",
  jwks_uri: "https://id.example.test/jwks",
  response_types_supported: ["code", "id_token"],
  grant_types_supported: ["authorization_code"],
  code_challenge_methods_supported: ["S256"],
  id_token_signing_alg_values_supported: ["RS256"],
  token_endpoint_auth_methods_supported: ["client_secret_basic"],
  ...overrides,
});

test("accepts metadata compatible with the configured Authorization Code and PKCE runtime", () => {
  const result = assessOidcServerMetadata(metadata(), configuration());
  assert.deepEqual(result, { ok: true, issues: [], warnings: [] });
});

test("requires an exact issuer match and HTTPS authorization, token and JWKS endpoints", () => {
  const result = assessOidcServerMetadata(metadata({
    issuer: "https://other.example.test",
    authorization_endpoint: "http://id.example.test/authorize",
    token_endpoint: "https://user:password@id.example.test/token",
    jwks_uri: "https://id.example.test/jwks#fragment",
  }), configuration());
  assert.equal(result.ok, false);
  assert.ok(result.issues.includes("ISSUER_MISMATCH"));
  assert.ok(result.issues.includes("AUTHORIZATION_ENDPOINT_INVALID"));
  assert.ok(result.issues.includes("TOKEN_ENDPOINT_INVALID"));
  assert.ok(result.issues.includes("JWKS_URI_INVALID"));
});

test("requires Authorization Code response and grant support", () => {
  const result = assessOidcServerMetadata(metadata({
    response_types_supported: ["id_token"],
    grant_types_supported: ["client_credentials"],
  }), configuration());
  assert.ok(result.issues.includes("AUTHORIZATION_CODE_FLOW_UNSUPPORTED"));
  assert.ok(result.issues.includes("AUTHORIZATION_CODE_GRANT_UNSUPPORTED"));
});

test("rejects an explicitly advertised PKCE list that omits S256", () => {
  const result = assessOidcServerMetadata(metadata({
    code_challenge_methods_supported: ["plain"],
  }), configuration());
  assert.ok(result.issues.includes("PKCE_S256_UNSUPPORTED"));
});

test("warns, but does not reject, providers that omit the optional PKCE metadata field", () => {
  const fields = metadata();
  delete fields.code_challenge_methods_supported;
  const result = assessOidcServerMetadata(fields, configuration());
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings, ["PKCE_S256_NOT_ADVERTISED"]);
});

test("requires at least one configured ID-token signing algorithm to be advertised", () => {
  const result = assessOidcServerMetadata(metadata({
    id_token_signing_alg_values_supported: ["HS256", "none"],
  }), configuration());
  assert.ok(result.issues.includes("ID_TOKEN_SIGNING_ALGORITHM_UNSUPPORTED"));
});

test("checks the configured token-endpoint client-authentication method", () => {
  const post = assessOidcServerMetadata(metadata({
    token_endpoint_auth_methods_supported: ["client_secret_post"],
  }), configuration());
  assert.ok(post.issues.includes("TOKEN_ENDPOINT_AUTH_METHOD_UNSUPPORTED"));

  const publicClient = assessOidcServerMetadata(metadata({
    token_endpoint_auth_methods_supported: ["none"],
  }), configuration({ clientAuthentication: "none" }));
  assert.equal(publicClient.ok, true);
});

test("applies the OIDC default client_secret_basic method when metadata omits the method list", () => {
  const fields = metadata();
  delete fields.token_endpoint_auth_methods_supported;
  assert.equal(assessOidcServerMetadata(fields, configuration()).ok, true);
  assert.ok(assessOidcServerMetadata(
    fields,
    configuration({ clientAuthentication: "client_secret_post" }),
  ).issues.includes("TOKEN_ENDPOINT_AUTH_METHOD_UNSUPPORTED"));
});
