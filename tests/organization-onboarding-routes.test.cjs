"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");
const { createHash } = require("node:crypto");
const runtime = require("../.test-dist/lib/server/auth/postgres-auth-runtime.js");
const authz = require("../.test-dist/lib/server/auth/postgres-authorization-runtime.js");
const create = require("../.test-dist/app/api/organizations/route.js");
const status = require("../.test-dist/app/api/organizations/[tenantId]/onboarding-status/route.js");
const invite = require("../.test-dist/app/api/organizations/[tenantId]/invitations/accept/route.js");
const { readBoundedJson } = require("../.test-dist/lib/server/auth/bounded-json.js");

const ORIGIN = "https://helixis.example.test";
const date = offset => new Date(Date.now() + offset).toISOString();
const TOKEN = "A".repeat(43);
const TENANT = "synthetic-tenant";
const context = (tenantId = TENANT) => ({params: Promise.resolve({tenantId})});

function req(path, body, overrides = {}) {
  const headers = new Headers({ origin: ORIGIN, cookie:"__Host-helixis_session=synthetic-cookie", "content-type":"application/json", ...overrides });
  return new NextRequest(ORIGIN + path, body === undefined ? {headers} : {method:"POST", headers, body:JSON.stringify(body)});
}
const requestPath = "/api/organizations";
const invitePath = requestPath + "/" + TENANT + "/invitations/accept";

test("bounded JSON validates media type, stream bytes (not Content-Length), UTF-8 and borrowed memory", async () => {
  const borrowed = Buffer.from('{"token":"synthetic"}');
  const stream = new ReadableStream({start(controller) {controller.enqueue(borrowed);controller.close();}});
  const r = await readBoundedJson(new Request(ORIGIN,{method:"POST",headers:{"content-type":"application/json"},body:stream,duplex:"half"}));
  assert.deepEqual(r,{ok:true,value:{token:"synthetic"}});
  assert.equal(borrowed.toString(),'{"token":"synthetic"}');
  const large = new ReadableStream({start(c){c.enqueue(new Uint8Array(4097));c.close();}});
  assert.equal((await readBoundedJson(new Request(ORIGIN,{method:"POST",headers:{"content-type":"application/json","content-length":"10"},body:large,duplex:"half"}))).status,413);
  assert.equal((await readBoundedJson(new Request(ORIGIN,{method:"POST",headers:{"content-type":"application/json-evil"},body:"{}"}))).status,415);
  assert.equal((await readBoundedJson(new Request(ORIGIN,{method:"POST",headers:{"content-type":"application/json"},body:new Uint8Array([0xff])}))).status,400);
  assert.equal((await readBoundedJson(new Request(ORIGIN,{method:"POST",headers:{"content-type":"application/json","content-length":"4097"},body:"{}"}))).status,413);
});

test("onboarding and invitation routes authenticate the exact person, reject forged authority, and expose only scoped results", async () => {
  const env = {
    HELIXIS_APP_ORIGIN: ORIGIN, HELIXIS_DATABASE_URL: "postgres://synthetic:synthetic@localhost:5432/disposable",
    HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY:"ab".repeat(32),
    HELIXIS_OIDC_ISSUER_URL:undefined, HELIXIS_OIDC_CLIENT_ID:undefined, HELIXIS_OIDC_CLIENT_SECRET:undefined,
    HELIXIS_OIDC_REDIRECT_URI:undefined,
  };
  const old = Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const originalAuth = runtime.getPostgresAuthRepository;
  const originalDatabase=runtime.getPostgresAuthDatabase;
  const originalRepo = authz.getPostgresOrganizationAccessRepository;
  let principal = {issuer:"https://synthetic-idp.test",subject:"synthetic-person",displayName:"Synthetic Person",
    authenticatedAt:date(-60000),expiresAt:date(600000),email:"person@example.test",emailVerified:true};
  let authenticated = true, creationCalls = 0, invitationCalls = 0, statusCalls = 0, record, limited=false;
  try {
    for (const [k,v] of Object.entries(env)) { if(v === undefined) delete process.env[k]; else process.env[k]=v; }
    runtime.getPostgresAuthDatabase=()=>({transaction:async work=>work({query:async sql=>sql.includes("set_config")?{rows:[]}:{rows:limited?[]:[{hits:1}]}})});
    runtime.getPostgresAuthRepository = () => ({
      async resolveSession(cookie) {
        assert.equal(cookie,"synthetic-cookie");
        return authenticated ? {sessionRef:"synthetic-session",principal,issuedAt:date(-60000),expiresAt:date(600000),lastAuthenticatedAt:date(-60000),revoked:false} : null;
      }
    });
    authz.getPostgresOrganizationAccessRepository = () => ({
      async createWithOwner(input) {
        creationCalls++;
        assert.equal(input.organization.status,"PENDING_REVIEW");
        assert.deepEqual(input.organization.owner,{issuer:principal.issuer,subject:principal.subject});
        assert.deepEqual(input.ownerMembership.roleIds,["organization-owner"]);
        assert.deepEqual(input.ownerMembership.facilityIds,[]);
        assert.match(input.organization.tenantId,/^[a-f0-9-]{36}$/);
        record=input.organization;
        return record;
      },
      async findOwnedOrganizationStatus(input) {
        statusCalls++;
        assert.equal(input.issuer,principal.issuer);
        assert.equal(input.subject,principal.subject);
        if (input.tenantId===record?.tenantId && input.issuer===record.owner.issuer && input.subject===record.owner.subject) return record;
        return null;
      },
      async consumeInvitation(input) {
        invitationCalls++;
        assert.equal(input.tenantId,TENANT);
        assert.equal(input.tokenDigest,createHash("sha256").update(TOKEN).digest("hex"));
        assert.equal(input.issuer,principal.issuer);
        assert.equal(input.subject,principal.subject);
        assert.equal(input.normalizedEmail,principal.email);
        if (invitationCalls > 1) return {status:"ALREADY_USED"};
        return {status:"ACCEPTED",membership:{membershipId:"m1",tenantId:TENANT,issuer:principal.issuer,subject:principal.subject,status:"ACTIVE",roleIds:["clinician"],facilityIds:["facility-one"]}};
      },
    });
    // Auth/CSRF is resolved before body parsing or any repository write.
    assert.equal((await create.POST(req(requestPath,{name:"Synthetic",type:"HOSPITAL"},{origin:"https://evil.example"}))).status,403);
    authenticated=false;
    assert.equal((await create.POST(req(requestPath,{name:"Synthetic",type:"HOSPITAL"}))).status,401);
    assert.equal((await invite.POST(req(invitePath,{token:TOKEN}),context())).status,401);
    authenticated=true;
    principal={...principal,emailVerified:false};
    assert.equal((await create.POST(req(requestPath,{name:"Synthetic",type:"HOSPITAL"}))).status,403);
    assert.equal((await invite.POST(req(invitePath,{token:TOKEN}),context())).status,403);
    principal={...principal,emailVerified:true};
    assert.equal((await create.POST(req(requestPath,{name:"Synthetic",type:"HOSPITAL",status:"ACTIVE",tenantId:TENANT}))).status,400);
    assert.equal((await create.POST(req(requestPath,{name:"Synthetic",type:"INVALID"}))).status,400);
    assert.equal((await invite.POST(req(invitePath,{token:TOKEN,roleIds:["organization-owner"]}),context())).status,400);
    assert.equal((await invite.POST(req(invitePath,{token:"short"}),context())).status,400);
    assert.equal((await invite.POST(req(invitePath,{token:TOKEN},{origin:"https://evil.example"}),context())).status,403);
    assert.equal(creationCalls,0);assert.equal(invitationCalls,0);
    const created = await create.POST(req(requestPath,{name:"Synthetic Hospital",type:"HOSPITAL"}));
    assert.equal(created.status,201);assert.equal(created.headers.get("cache-control"),"no-store");
    const projection = await created.json();
    assert.deepEqual(Object.keys(projection.organization).sort(),["name","status","tenantId","type"]);
    assert.equal(projection.organization.status,"PENDING_REVIEW");
    const ownerStatus = await status.GET(req(requestPath+"/"+record.tenantId+"/onboarding-status"),context(record.tenantId));
    assert.equal(ownerStatus.status,200);
    assert.deepEqual(await ownerStatus.json(),projection);
    principal={...principal,subject:"unrelated-person"};
    assert.equal((await status.GET(req(requestPath+"/"+record.tenantId+"/onboarding-status"),context(record.tenantId))).status,404);
    assert.equal((await status.GET(req(requestPath+"/unknown/onboarding-status"),context("unknown"))).status,404);
    assert.equal(statusCalls,3);
    principal={...principal,subject:"synthetic-person"};
    const accepted = await invite.POST(req(invitePath,{token:TOKEN}),context());
    assert.equal(accepted.status,200);assert.equal(accepted.headers.get("referrer-policy"),"no-referrer");
    const result=await accepted.json();
    assert.equal(result.membership.tenantId,TENANT);
    assert.equal(JSON.stringify(result).includes(TOKEN),false);
    assert.equal((await invite.POST(req(invitePath,{token:TOKEN}),context())).status,409);
    assert.equal(creationCalls,1);assert.equal(invitationCalls,2);
    limited=true;
    const throttled=await create.POST(req(requestPath,{name:"Synthetic Hospital",type:"HOSPITAL"}));
    assert.equal(throttled.status,429);assert.ok(Number(throttled.headers.get("retry-after"))>0);
    assert.equal((await invite.POST(req(invitePath,{token:TOKEN}),context())).status,429);
    assert.equal(creationCalls,1);assert.equal(invitationCalls,2);
  } finally {
    runtime.getPostgresAuthRepository=originalAuth;
    runtime.getPostgresAuthDatabase=originalDatabase;
    authz.getPostgresOrganizationAccessRepository=originalRepo;
    for (const [k,v] of Object.entries(old)) { if(v === undefined) delete process.env[k]; else process.env[k]=v; }
  }
});
