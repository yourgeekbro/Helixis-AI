const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const { PostgresGovernanceRegisterRepository } = require("../.test-dist/lib/domain/governance/postgres-governance-register-repository.js");
const { PostgresGovernanceApprovalEventRepository } = require("../.test-dist/lib/domain/governance/postgres-governance-approval-event-repository.js");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL approval events are tenant-isolated and append-only against immutable register versions", {skip:!databaseUrl}, async()=>{
 const admin=new Pool({connectionString:databaseUrl,max:4});
 const role="helixis_approvals_"+process.pid, password=randomBytes(24).toString("hex");
 let appPool;
 const makeDb=()=>({async transaction(work){const client=await appPool.connect();try{
  await client.query("BEGIN");const result=await work({async query(sql,parameters=[]){
   const r=await client.query(sql,parameters);return {rows:r.rows};}});
  await client.query("COMMIT");return result;
 }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}}});
 try{
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  await admin.query(fs.readFileSync("db/migrations/0005_governance_register_versions.sql","utf8"));
  await admin.query(fs.readFileSync("db/migrations/0006_governance_approval_events.sql","utf8"));
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await admin.query(`GRANT SELECT,INSERT ON helixis_governance_register_versions,helixis_governance_approval_events TO ${role}`);
  const url=new URL(databaseUrl);url.username=role;url.password=password;
  appPool=new Pool({connectionString:url.toString(),max:4});
  const registerRepo=new PostgresGovernanceRegisterRepository(makeDb());
  await registerRepo.append({tenantId:"tenant-a",registerId:"register-a",version:1,previousVersion:null,
   idempotencyKey:"register-request-0001",actor:{issuer:"https://issuer.example",subject:"reviewer"},
   snapshot:{registerId:"register-a",profileVersion:"P30-v1",decision:"BLOCKED"}});
  const eventRepo=new PostgresGovernanceApprovalEventRepository(makeDb());
  const event={tenantId:"tenant-a",payload:{eventId:"event-a",registerId:"register-a",registerVersion:1,
   role:"SECURITY",sequence:1,eventType:"REQUESTED"},signature:{keyId:"key-a",purpose:"APPROVAL_LIFECYCLE_EVENT",
   signedAt:"2026-12-29T11:00:00Z",payload:{eventId:"event-a"},signature:"A".repeat(86)},
   verifiedKeyId:"key-a",verifiedSignerRef:"reviewer",signatureVerifiedAt:"2026-12-29T11:00:00Z",
   idempotencyKey:"approval-request-0001",requestFingerprint:"a".repeat(64)};
  assert.equal(await eventRepo.append(event),"APPENDED");
  assert.equal((await eventRepo.list({tenantId:"tenant-a",registerId:"register-a",registerVersion:1,role:"SECURITY"})).length,1);
  assert.deepEqual(await eventRepo.list({tenantId:"tenant-b",registerId:"register-a",registerVersion:1,role:"SECURITY"}),[]);
  await assert.rejects(()=>eventRepo.append({...event,payload:{...event.payload,sequence:1,eventId:"event-b"},
   idempotencyKey:"approval-request-0002"}),/foreign key|violates|sequence/i);
  async function expectDenied(sql){
   const client=await appPool.connect();
   try{
    await client.query("BEGIN");await client.query("SELECT set_config('helixis.tenant_id',$1,true)",["tenant-a"]);
    await assert.rejects(()=>client.query(sql),e=>e.code==="42501");
    await client.query("ROLLBACK");
   }catch(error){try{await client.query("ROLLBACK");}catch{}throw error;}
   finally{client.release();}
  }
  await expectDenied("UPDATE helixis_governance_approval_events SET event_type='REVOKED'");
  await expectDenied("DELETE FROM helixis_governance_approval_events");
  await assert.rejects(()=>admin.query("UPDATE helixis_governance_approval_events SET event_type='REVOKED'"),
   e=>e.code==="P0001" && /append-only/i.test(e.message));
 }finally{
  if(appPool)await appPool.end();
  await admin.query("DROP TABLE IF EXISTS helixis_governance_approval_events CASCADE");
  await admin.query("DROP FUNCTION IF EXISTS helixis_reject_governance_approval_event_mutation() CASCADE");
  await admin.query("DROP TABLE IF EXISTS helixis_governance_register_versions CASCADE");
  await admin.query("DROP FUNCTION IF EXISTS helixis_reject_governance_register_mutation() CASCADE");
  await admin.query(`DROP OWNED BY ${role}`);await admin.query(`DROP ROLE IF EXISTS ${role}`);await admin.end();
 }
});
