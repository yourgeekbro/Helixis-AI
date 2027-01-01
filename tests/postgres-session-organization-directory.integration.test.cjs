const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createHash, randomUUID, randomBytes } = require("node:crypto");
const { Client } = require("pg");
const { listDashboardOrganizations } = require("../.test-dist/lib/server/auth/dashboard-organization-directory.js");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;
const hash = value => createHash("sha256").update(value).digest("hex");
test("session directory returns only live identity memberships without broadening runtime RLS", { skip: !databaseUrl }, async () => {
  const client = new Client({ connectionString: databaseUrl });
  const role = "helixis_directory_test_" + process.pid;
  const prefix = "directory-" + randomUUID();
  const issuer = "https://directory.synthetic.test/" + prefix;
  const subject = "synthetic-user";
  const ids = ["a","b","other","wrong-issuer","suspended-member","suspended-org"].map(x => prefix + "-" + x);
  const cookie = randomBytes(32).toString("base64url");
  const sessionRef = randomUUID();
  const now = new Date();
  const earlier = new Date(now.getTime() - 3600000);
  const later = new Date(now.getTime() + 3600000);
  const db = { query: async (sql, params) => client.query(sql, params) };
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const file of ["0008_oidc_sessions.sql","0009_tenant_authorization.sql","0036_session_organization_directory.sql"]) {
      await client.query(fs.readFileSync("db/migrations/" + file,"utf8"));
    }
    await client.query("CREATE ROLE " + role + " NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO " + role);
    await client.query("GRANT SELECT ON helixis_organizations,helixis_organization_memberships TO " + role);
    const fn = "public.helixis_list_session_organizations(uuid,text)";
    assert.equal((await client.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,fn])).rows[0].allowed,false);
    await client.query("GRANT EXECUTE ON FUNCTION " + fn + " TO " + role);
    for (const [i,id] of ids.entries()) {
      await client.query("INSERT INTO helixis_organizations(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) VALUES($1,$2,'HOSPITAL',$3,$4,$5,$6,$6)",
        [id,"Synthetic " + i,i===5?"SUSPENDED":"ACTIVE",issuer,subject,now]);
      await client.query("INSERT INTO helixis_organization_memberships(tenant_id,membership_id,issuer,subject,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$6)",
        [id,randomUUID(),i===3?issuer+"/other":issuer,i===2?"other-user":subject,i===4?"SUSPENDED":"ACTIVE",now]);
    }
    await client.query("INSERT INTO helixis_web_sessions(session_ref,session_token_digest,issuer,subject,display_name,authenticated_at,token_expires_at,issued_at,expires_at,last_authenticated_at) VALUES($1,$2,$3,$4,'Synthetic user',$5,$6,$5,$6,$5)",
      [sessionRef,hash(cookie),issuer,subject,earlier,later]);
    const session = { sessionRef, revoked:false };
    await client.query("SET LOCAL ROLE " + role);
    await client.query("SELECT set_config('helixis.tenant_id','',true)");
    assert.equal((await client.query("SELECT tenant_id FROM helixis_organizations")).rowCount,0);
    assert.equal((await client.query("SELECT tenant_id FROM helixis_organization_memberships")).rowCount,0);
    const expected = { ok:true, organizations: [{tenantId:ids[0],name:"Synthetic 0"},{tenantId:ids[1],name:"Synthetic 1"}], truncated:false };
    assert.deepEqual(await listDashboardOrganizations(session,cookie,db),expected);
    // A stale/incorrect tenant GUC must not expand the identity-bound directory.
    await client.query("SELECT set_config('helixis.tenant_id',$1,true)",[ids[2]]);
    assert.deepEqual(await listDashboardOrganizations(session,cookie,db),expected);
    assert.deepEqual(await listDashboardOrganizations(session,randomBytes(32).toString("base64url"),db),{ok:true,organizations:[],truncated:false});
    assert.deepEqual(await listDashboardOrganizations({sessionRef:randomUUID(),revoked:false},cookie,db),{ok:true,organizations:[],truncated:false});
    assert.deepEqual(await listDashboardOrganizations(session,undefined,db),{ok:false});
    await client.query("RESET ROLE");
    await client.query("UPDATE helixis_web_sessions SET revoked_at=now() WHERE session_ref=$1",[sessionRef]);
    await client.query("SET LOCAL ROLE " + role);
    assert.deepEqual(await listDashboardOrganizations(session,cookie,db),{ok:true,organizations:[],truncated:false});
    await client.query("RESET ROLE");
    await client.query("UPDATE helixis_web_sessions SET revoked_at=NULL,issued_at=$2,expires_at=$3 WHERE session_ref=$1",[sessionRef,new Date(earlier.getTime()-3600000),earlier]);
    await client.query("SET LOCAL ROLE " + role);
    assert.deepEqual(await listDashboardOrganizations(session,cookie,db),{ok:true,organizations:[],truncated:false});
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
