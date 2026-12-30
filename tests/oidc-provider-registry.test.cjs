const test=require("node:test");
const assert=require("node:assert/strict");
const {
 StaticOidcProviderRegistry,
 resolveOidcProvider,
 validateInstitutionOidcProvider,
 validateOidcProviderRegistry,
}=require("../.test-dist/lib/server/auth/oidc-provider-registry.js");

const makeProvider=(overrides={})=>({
 providerId:"hospital-a-entra",
 tenantId:"tenant-a",
 displayName:"Hospital A Microsoft Entra",
 status:"ENABLED",
 clientAuthentication:"client_secret_basic",
 clientSecretReference:"env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A",
 configuration:{
  issuerUrl:"https://login.example.test/tenant-a/v2.0",
  clientId:"helixis-hospital-a",
  redirectUri:"https://helixis.example.test/api/auth/oidc/callback/tenant-a/hospital-a-entra",
  scopes:["openid","profile","email"],
  allowedSigningAlgorithms:["RS256"],
  maxAuthenticationAgeSeconds:600,
 },
 ...overrides,
});

test("resolves only an enabled provider registered for the requested tenant and provider ID",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider()]);
 const result=await resolveOidcProvider(registry,{tenantId:"tenant-a",providerId:"hospital-a-entra"});
 assert.equal(result.ok,true);
 assert.equal(result.provider.configuration.issuerUrl,"https://login.example.test/tenant-a/v2.0");
 assert.equal(result.provider.tenantId,"tenant-a");
});

test("does not resolve a provider registered to another tenant",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider()]);
 const result=await resolveOidcProvider(registry,{tenantId:"tenant-b",providerId:"hospital-a-entra"});
 assert.deepEqual(result,{ok:false,reason:"PROVIDER_NOT_FOUND"});
});

test("ignores caller-supplied issuer URLs and resolves only the trusted registry entry",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider()]);
 const result=await resolveOidcProvider(registry,{
  tenantId:"tenant-a",providerId:"hospital-a-entra",
  issuerUrl:"https://attacker.example",
 });
 assert.equal(result.ok,true);
 assert.equal(result.provider.configuration.issuerUrl,"https://login.example.test/tenant-a/v2.0");
});

test("disabled providers fail closed",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider({status:"DISABLED"})]);
 const result=await resolveOidcProvider(registry,{tenantId:"tenant-a",providerId:"hospital-a-entra"});
 assert.deepEqual(result,{ok:false,reason:"PROVIDER_DISABLED"});
});

test("pending approval providers are valid registry records but unavailable for sign-in",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider({status:"PENDING_APPROVAL"})]);
 const result=await resolveOidcProvider(registry,{tenantId:"tenant-a",providerId:"hospital-a-entra"});
 assert.deepEqual(result,{ok:false,reason:"PROVIDER_DISABLED"});
});

test("rejects malformed provider scope before looking it up",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider()]);
 const result=await resolveOidcProvider(registry,{tenantId:"tenant-a",providerId:"../issuer"});
 assert.deepEqual(result,{ok:false,reason:"REQUEST_SCOPE_INVALID"});
});

test("same provider IDs may be used by different tenants without cross-tenant resolution",async()=>{
 const registry=new StaticOidcProviderRegistry([
  makeProvider(),
  makeProvider({
   tenantId:"tenant-b",
   displayName:"Hospital B Identity",
   configuration:{
    issuerUrl:"https://login.example.test/tenant-b/v2.0",
    clientId:"helixis-hospital-b",
    redirectUri:"https://helixis.example.test/api/auth/oidc/callback/tenant-b/hospital-a-entra",
    scopes:["openid","profile"],
    allowedSigningAlgorithms:["RS256"],
    maxAuthenticationAgeSeconds:600,
   },
  }),
 ]);
 const result=await resolveOidcProvider(registry,{tenantId:"tenant-b",providerId:"hospital-a-entra"});
 assert.equal(result.ok,true);
 assert.equal(result.provider.configuration.clientId,"helixis-hospital-b");
});

test("rejects duplicate provider IDs and ambiguous same-tenant issuer registrations",()=>{
 const duplicateId=validateOidcProviderRegistry([makeProvider(),makeProvider()]);
 assert.ok(duplicateId.includes("DUPLICATE_TENANT_PROVIDER_ID"));

 const duplicateIssuer=validateOidcProviderRegistry([
  makeProvider(),
  makeProvider({
   providerId:"hospital-a-alternate",
   configuration:{
    ...makeProvider().configuration,
    clientId:"different-client",
    redirectUri:"https://helixis.example.test/api/auth/oidc/callback/tenant-a/hospital-a-alternate",
   },
  }),
 ]);
 assert.ok(duplicateIssuer.includes("DUPLICATE_TENANT_ISSUER"));
});

test("binds each registered callback URI to both the tenant and provider identifiers",()=>{
 const provider=makeProvider({
  configuration:{
   ...makeProvider().configuration,
   redirectUri:"https://helixis.example.test/api/auth/oidc/callback/tenant-b/hospital-a-entra",
  },
 });
 assert.ok(validateInstitutionOidcProvider(provider).includes("REDIRECT_URI_PROVIDER_SCOPE_MISMATCH"));
});

test("requires a secret-manager reference for confidential clients",()=>{
 const provider=makeProvider({clientSecretReference:undefined});
 assert.ok(validateInstitutionOidcProvider(provider).includes("CLIENT_SECRET_REFERENCE_REQUIRED"));
});

test("rejects unsupported secret-reference schemes",()=>{
 const provider=makeProvider({clientSecretReference:"secrets/helixis/tenant-a/oidc-client"});
 assert.ok(validateInstitutionOidcProvider(provider).includes("CLIENT_SECRET_REFERENCE_INVALID"));
});

test("public PKCE clients do not accept a secret reference",()=>{
 const provider=makeProvider({
  clientAuthentication:"none",
  clientSecretReference:"secrets/should-not-exist",
 });
 assert.ok(validateInstitutionOidcProvider(provider).includes("CLIENT_SECRET_REFERENCE_UNEXPECTED"));
});

test("rejects plaintext client secrets in registry records",()=>{
 const provider=makeProvider({clientSecret:"do-not-store-this"});
 assert.ok(validateInstitutionOidcProvider(provider).includes("CLIENT_SECRET_MUST_NOT_BE_STORED"));
});

test("rejects invalid OIDC metadata and malformed display names",()=>{
 const provider=makeProvider({
  displayName:" Hospital A ",
  configuration:{
   issuerUrl:"http://identity.example.test",
   clientId:"",
   redirectUri:"https://helixis.example.test/callback",
   scopes:["profile"],
   allowedSigningAlgorithms:["none"],
   maxAuthenticationAgeSeconds:0,
  },
 });
 const issues=validateInstitutionOidcProvider(provider);
 assert.ok(issues.includes("DISPLAY_NAME_INVALID"));
 assert.ok(issues.includes("OIDC_CONFIGURATION_INVALID"));
});

test("returns safe failure results when the registry is unavailable or violates tenant scope",async()=>{
 const unavailable={async findProvider(){throw new Error("database unavailable");}};
 assert.deepEqual(
  await resolveOidcProvider(unavailable,{tenantId:"tenant-a",providerId:"hospital-a-entra"}),
  {ok:false,reason:"REGISTRY_UNAVAILABLE"},
 );

 const mismatched={async findProvider(){return makeProvider({tenantId:"tenant-b"});}};
 assert.deepEqual(
  await resolveOidcProvider(mismatched,{tenantId:"tenant-a",providerId:"hospital-a-entra"}),
  {ok:false,reason:"REGISTRY_SCOPE_MISMATCH"},
 );
});

test("registry lookups return copies so callers cannot mutate trusted configuration",async()=>{
 const registry=new StaticOidcProviderRegistry([makeProvider()]);
 const first=await registry.findProvider({tenantId:"tenant-a",providerId:"hospital-a-entra"});
 first.configuration.scopes.push("admin");
 const second=await registry.findProvider({tenantId:"tenant-a",providerId:"hospital-a-entra"});
 assert.deepEqual(second.configuration.scopes,["openid","profile","email"]);
});
