"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");
const runtime = require("../.test-dist/lib/server/auth/postgres-auth-runtime.js");
const authorization = require("../.test-dist/lib/server/auth/postgres-authorization-runtime.js");
const api = require("../.test-dist/lib/server/auth/organization-api-context.js");
const logout = require("../.test-dist/app/api/auth/logout/route.js");

test("organization session paths do not require a legacy global OIDC issuer", async () => {
  const values = {
    HELIXIS_APP_ORIGIN: "https://helixis.example",
    HELIXIS_DATABASE_URL: "postgres://synthetic:synthetic@localhost:5432/disposable",
    HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY: "ab".repeat(32),
    HELIXIS_OIDC_ISSUER_URL: undefined,
    HELIXIS_OIDC_CLIENT_ID: undefined,
    HELIXIS_OIDC_CLIENT_SECRET: undefined,
    HELIXIS_OIDC_REDIRECT_URI: undefined,
  };
  const original = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  const originalDatabase = runtime.getPostgresAuthDatabase;
  const originalAuth = runtime.getPostgresAuthRepository;
  const originalOrganization = authorization.getPostgresOrganizationAccessRepository;
  let databaseCalls = 0;
  let identityCalls = 0;
  let membershipCalls = 0;
  let revoked = 0;
  const date = offset => new Date(Date.now() + offset).toISOString();
  const principal = { issuer: "https://institution.example", subject: "synthetic-person", displayName: "Synthetic Person", authenticatedAt: date(-10000), expiresAt: date(60000) };
  try {
    for (const [key,value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    runtime.getPostgresAuthDatabase = config => {
      assert.equal(config.appOrigin, values.HELIXIS_APP_ORIGIN); databaseCalls++;
      return { async query() { throw new Error("No actual database calls permitted"); }, async transaction(work) { return work({async query(sql){
        if(sql.includes("set_config('helixis.beta_identity_digest'"))return {rows:[]};
        assert.match(sql,/helixis_beta_mutation_limits/);return {rows:[{hits:1}]};
      }}); } };
    };
    assert.ok(originalOrganization());
    assert.equal(databaseCalls,1);
    runtime.getPostgresAuthRepository = config => {
      assert.equal(config.appOrigin,values.HELIXIS_APP_ORIGIN);
      return { async resolveSession() { identityCalls++; return { sessionRef:"synthetic-session", principal, issuedAt:date(-10000), expiresAt:date(60000), lastAuthenticatedAt:date(-10000), revoked:false }; }, async revokeSession(ref) { assert.equal(ref,"synthetic-session"); revoked++; } };
    };
    authorization.getPostgresOrganizationAccessRepository = config => {
      assert.equal(config.appOrigin,values.HELIXIS_APP_ORIGIN);
      return {
        async findMembership({issuer,subject,tenantId}) { membershipCalls++; assert.equal(issuer,principal.issuer); assert.equal(subject,principal.subject); return {organizationStatus:"ACTIVE",membership:{issuer,subject,tenantId,membershipId:"synthetic-membership",status:"ACTIVE",roleIds:[],facilityIds:[]}}; },
        async findRoles() { return []; }
      };
    };
    const request = new NextRequest("https://helixis.example/api/organizations/tenant-a/memberships", { headers: { cookie:"__Host-helixis_session=synthetic-cookie", origin:values.HELIXIS_APP_ORIGIN } });
    const authenticated = await api.resolveAuthenticatedApiContext(request);
    assert.equal(authenticated.ok,true);
    const tenant = await api.resolveOrganizationApiContext(request,"tenant-a",true);
    assert.equal(tenant.ok,true);
    assert.equal(membershipCalls,1);
    const denied = await api.resolveOrganizationApiContext(new NextRequest(request.url,{headers:{origin:"https://other.example",cookie:"__Host-helixis_session=synthetic-cookie"}}),"tenant-a",true);
    assert.equal(denied.ok,false); assert.equal(denied.response.status,403);
    assert.equal(identityCalls,2); assert.equal(membershipCalls,1);
    const logoutResponse = await logout.POST(new NextRequest("https://helixis.example/api/auth/logout", {method:"POST", headers:{origin:values.HELIXIS_APP_ORIGIN,cookie:"__Host-helixis_session=synthetic-cookie"}}));
    assert.equal(logoutResponse.status,303); assert.equal(revoked,1);
    assert.equal(logoutResponse.headers.get("location"),"https://helixis.example/sign-in");
    assert.match(logoutResponse.headers.get("set-cookie"),/Max-Age=0/i);
  } finally {
    runtime.getPostgresAuthDatabase=originalDatabase;
    runtime.getPostgresAuthRepository=originalAuth;
    authorization.getPostgresOrganizationAccessRepository=originalOrganization;
    for (const [key,value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
});
