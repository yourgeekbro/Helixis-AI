const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {randomBytes}=require("node:crypto");
const {Pool}=require("pg");
const {PostgresGovernanceRegisterRepository}=require("../.test-dist/lib/domain/governance/postgres-governance-register-repository.js");
const {PostgresGovernanceAuditRepository}=require("../.test-dist/lib/domain/governance/postgres-governance-audit-repository.js");
const databaseUrl=process.env.HELIXIS_TEST_DATABASE_URL;
test("PostgreSQL governance audit ledger serializes appends, scopes tenants, and rejects mutation",{skip:!databaseUrl},async()=>{
 const admin=new Pool({connectionString:databaseUrl,max:4}),role="helixis_audit_"+process.pid,password=randomBytes(24).toString("hex");let appPool;
 const db=()=>({async transaction(work){const client=await appPool.connect();try{await client.query("BEGIN");const result=await work({async query(sql,parameters=[]){const r=await client.query(sql,parameters);return{rows:r.rows};}});await client.query("COMMIT");return result;}catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}}});
 try{
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  await admin.query(fs.readFileSync("db/migrations/0005_governance_register_versions.sql","utf8"));
  await admin.query(fs.readFileSync("db/migrations/0007_governance_audit_ledger.sql","utf8"));
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await admin.query(`GRANT SELECT,INSERT ON helixis_governance_register_versions,helixis_governance_audit_ledger TO ${role}`);
  const url=new URL(databaseUrl);url.username=role;url.password=password;appPool=new Pool({connectionString:url.toString(),max:4});
  const register=new PostgresGovernanceRegisterRepository(db());
  await register.append({tenantId:"tenant-a",registerId:"register-a",version:1,previousVersion:null,
   idempotencyKey:"reg-request-0001",actor:{issuer:"https://issuer.example",subject:"reviewer"},
   snapshot:{registerId:"register-a",profileVersion:"P30-v1",decision:"BLOCKED"}});
  const audit=new PostgresGovernanceAuditRepository(db());
  const payload={auditId:"audit-1",registerId:"register-a",registerVersion:1,eventType:"REGISTER_VERSION_APPENDED",
   action:"APPEND_REGISTER",outcome:"SUCCESS",occurredAt:"2026-12-29T11:00:00.000Z",
   actorIssuer:"https://issuer.example",actorSubject:"reviewer",reason:null,requestId:"request-1"};
  const first=await audit.append({tenantId:"tenant-a",idempotencyKey:"audit-request-0001",payload});
  assert.equal(first.payload.sequence,1);
  const retry=await audit.append({tenantId:"tenant-a",idempotencyKey:"audit-request-0001",payload});
  assert.equal(retry.eventHash,first.eventHash);
  const second=await audit.append({tenantId:"tenant-a",idempotencyKey:"audit-request-0002",
   payload:{...payload,auditId:"audit-2",requestId:"request-2"}});
  assert.equal(second.payload.sequence,2);assert.equal(second.previousHash,first.eventHash);
  assert.deepEqual(await audit.list({tenantId:"tenant-b",registerId:"register-a"}),[]);
  assert.equal((await audit.list({tenantId:"tenant-a",registerId:"register-a"})).length,2);
  const client=await appPool.connect();try{await client.query("BEGIN");await client.query("SELECT set_config('helixis.tenant_id',$1,true)",["tenant-a"]);
   await assert.rejects(()=>client.query("UPDATE helixis_governance_audit_ledger SET event_type='REVIEW_SUBMITTED'"),e=>e.code==="42501");
   await client.query("ROLLBACK");}finally{client.release();}
  await assert.rejects(()=>admin.query("DELETE FROM helixis_governance_audit_ledger"),e=>e.code==="P0001"&&/append-only/i.test(e.message));
 }finally{if(appPool)await appPool.end();await admin.query("DROP TABLE IF EXISTS helixis_governance_audit_ledger CASCADE");
  await admin.query("DROP FUNCTION IF EXISTS helixis_reject_governance_audit_mutation() CASCADE");
  await admin.query("DROP TABLE IF EXISTS helixis_governance_register_versions CASCADE");
  await admin.query("DROP FUNCTION IF EXISTS helixis_reject_governance_register_mutation() CASCADE");
  await admin.query(`DROP OWNED BY ${role}`);await admin.query(`DROP ROLE IF EXISTS ${role}`);await admin.end();}
});
