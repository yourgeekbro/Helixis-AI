const test=require("node:test");
const assert=require("node:assert/strict");
const {EnvironmentOidcProviderClientSecretResolver}=require("../.test-dist/lib/server/auth/oidc-provider-secret-resolver.js");

test("resolves a supported environment secret reference exactly",async()=>{
 const secret="synthetic-provider-secret";
 const resolver=new EnvironmentOidcProviderClientSecretResolver({HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A:secret});
 assert.equal(await resolver.resolve("env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A"),secret);
});
test("rejects unsupported references and missing environment secrets",async()=>{
 const resolver=new EnvironmentOidcProviderClientSecretResolver({});
 await assert.rejects(()=>resolver.resolve("https://attacker.example/secret"),/REFERENCE_UNSUPPORTED/);
 await assert.rejects(()=>resolver.resolve("env:AWS_SECRET_ACCESS_KEY"),/REFERENCE_UNSUPPORTED/);
 await assert.rejects(()=>resolver.resolve("env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A"),/SECRET_UNAVAILABLE/);
});
