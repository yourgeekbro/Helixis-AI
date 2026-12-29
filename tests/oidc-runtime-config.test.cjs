const test=require("node:test");
const assert=require("node:assert/strict");
const {loadOidcRuntimeConfiguration,OidcRuntimeConfigurationError}=require("../.test-dist/lib/server/auth/oidc-runtime-config.js");

const validEnv=()=>({
 NODE_ENV:"test",
 HELIXIS_OIDC_ISSUER_URL:"https://identity.example.test/tenant",
 HELIXIS_OIDC_CLIENT_ID:"helixis-web",
 HELIXIS_OIDC_CLIENT_SECRET:"synthetic-test-secret",
 HELIXIS_OIDC_CLIENT_AUTH_METHOD:"client_secret_basic",
 HELIXIS_OIDC_REDIRECT_URI:"https://helixis.example.test/api/auth/oidc/callback",
 HELIXIS_OIDC_ALLOWED_ALGORITHMS:"RS256,ES256",
 HELIXIS_OIDC_MAX_AUTH_AGE_SECONDS:"600",
 HELIXIS_APP_ORIGIN:"https://helixis.example.test",
 HELIXIS_DATABASE_URL:"postgres://test:test@localhost:5432/helixis_test",
 HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY:"a".repeat(64),
});

test("loads a valid provider-neutral OIDC configuration without choosing an identity vendor",()=>{
 const config=loadOidcRuntimeConfiguration(validEnv());
 assert.equal(config.issuerUrl,"https://identity.example.test/tenant");
 assert.equal(config.clientAuthentication,"client_secret_basic");
 assert.deepEqual(config.allowedSigningAlgorithms,["RS256","ES256"]);
 assert.equal(config.sessionTtlSeconds,28800);
 assert.deepEqual(config.acceptedMfaAmrValues,[]);
});

test("requires client authentication credentials unless a public PKCE client is explicitly selected",()=>{
 const env=validEnv();delete env.HELIXIS_OIDC_CLIENT_SECRET;
 assert.throws(()=>loadOidcRuntimeConfiguration(env),e=>e.code==="CLIENT_SECRET_REQUIRED");
 env.HELIXIS_OIDC_CLIENT_AUTH_METHOD="none";
 assert.equal(loadOidcRuntimeConfiguration(env).clientAuthentication,"none");
});

test("rejects a redirect URI that does not exactly match the app origin and callback path",()=>{
 const env=validEnv();env.HELIXIS_OIDC_REDIRECT_URI="https://attacker.example/callback";
 assert.throws(()=>loadOidcRuntimeConfiguration(env),e=>e.code==="REDIRECT_URI_NOT_CANONICAL_CALLBACK");
});

test("requires HTTPS for issuer, app origin and non-local database connections",()=>{
 const env=validEnv();env.HELIXIS_OIDC_ISSUER_URL="http://identity.example.test";
 assert.throws(()=>loadOidcRuntimeConfiguration(env),e=>e.code.includes("ISSUER_URL"));
 const remote=validEnv();remote.HELIXIS_DATABASE_URL="postgres://user:pass@db.example.test/app";
 assert.throws(()=>loadOidcRuntimeConfiguration(remote),e=>e.code==="DATABASE_TLS_REQUIRED");
});

test("requires a 256-bit transaction encryption key and bounded session lifetime",()=>{
 const env=validEnv();env.HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY="too-short";
 assert.throws(()=>loadOidcRuntimeConfiguration(env),e=>e.code==="TRANSACTION_ENCRYPTION_KEY_MUST_BE_256_BIT");
 const session=validEnv();session.HELIXIS_SESSION_TTL_SECONDS="999999";
 assert.throws(()=>loadOidcRuntimeConfiguration(session),e=>e.code==="SESSION_TTL_INVALID");
});

test("only allow-listed OIDC AMR values are accepted for MFA evidence",()=>{
 const env=validEnv();env.HELIXIS_OIDC_MFA_AMR_VALUES="otp,hwk";
 assert.deepEqual(loadOidcRuntimeConfiguration(env).acceptedMfaAmrValues,["otp","hwk"]);
});
