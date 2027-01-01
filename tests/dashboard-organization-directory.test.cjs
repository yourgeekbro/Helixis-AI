const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { listDashboardOrganizations } = require("../.test-dist/lib/server/auth/dashboard-organization-directory.js");
const session = { sessionRef:randomUUID(), revoked:false };
const cookie = "A".repeat(43);
test("directory uses only the server session and cookie digest; caps the projection", async () => {
  const db = { query: async (sql, params) => {
    assert.match(sql,/public\.helixis_list_session_organizations/);
    assert.deepEqual(params,[session.sessionRef,createHash("sha256").update(cookie).digest("hex")]);
    return {rows:Array.from({length:101},(_,i)=>({tenant_id:"synthetic-"+i,organization_name:"Synthetic "+i,issuer:"not returned"}))};
  }};
  const result = await listDashboardOrganizations(session,cookie,db);
  assert.equal(result.ok,true);
  assert.equal(result.truncated,true);
  assert.equal(result.organizations.length,100);
  assert.deepEqual(result.organizations[0],{tenantId:"synthetic-0",name:"Synthetic 0"});
});
test("directory fails closed without a valid session/cookie or on database failure", async () => {
  const never = {query:async()=>assert.fail("must not query")};
  assert.deepEqual(await listDashboardOrganizations(session,undefined,never),{ok:false});
  assert.deepEqual(await listDashboardOrganizations({...session,revoked:true},cookie,never),{ok:false});
  assert.deepEqual(await listDashboardOrganizations({...session,sessionRef:"bad"},cookie,never),{ok:false});
  assert.deepEqual(await listDashboardOrganizations(session,cookie,{query:async()=>{throw Error("private database detail");}}),{ok:false});
});
