const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPairSync,randomBytes}=require("node:crypto");
const fs=require("node:fs");
const {Pool}=require("pg");
const {PostgresSandboxRunnerTrustRepository}=require("../.test-dist/lib/domain/integration/postgres-sandbox-runner-trust-repository.js");
const databaseUrl=process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL trusted runner registry and nonce store are append-only, idempotent and replay-safe",{skip:!databaseUrl},async()=>{
 const admin=new Pool({connectionString:databaseUrl,max:5});
 const role="helixis_sandbox_trust_"+process.pid;
 const password=randomBytes(24).toString("hex");
 let appPool;
 const migrations=["db/migrations/0005_sandbox_runner_trust.sql"];
 async function transaction(pool,work){
  const client=await pool.connect();
  try{await client.query("BEGIN");const value=await work({async query(sql,parameters=[]){const r=await client.query(sql,parameters);return {rows:r.rows};}});await client.query("COMMIT");return value;}
  catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
 }
 try{
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  for(const path of migrations) await admin.query(fs.readFileSync(path,"utf8"));
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await admin.query(`GRANT SELECT,INSERT ON helixis_sandbox_runner_keys,helixis_sandbox_runner_key_events,helixis_sandbox_runner_attestation_nonces TO ${role}`);
  const url=new URL(databaseUrl);url.username=role;url.password=password;
  appPool=new Pool({connectionString:url.toString(),max:5});
  const db={transaction:(work)=>transaction(appPool,work)};
  const repo=new PostgresSandboxRunnerTrustRepository(db);
  const pair=generateKeyPairSync("ed25519");
  const key={issuer:"synthetic-runner",keyId:"key-v1",runnerIds:["runner-a"],
   publicKeyPem:pair.publicKey.export({type:"spki",format:"pem"}).toString(),
   audiences:["sandbox-test"],validFrom:"2026-01-01T00:00:00.000Z",
   validUntil:"2027-01-01T00:00:00.000Z",status:"ACTIVE"};
  const registration={key,actorRef:"platform-security-reviewer",reason:"Synthetic conformance fixture",
   idempotencyKey:"register-1",eventId:"event-register-1",occurredAt:"2026-12-30T08:00:00.000Z"};
  assert.equal(await repo.registerKey(registration),"APPENDED");
  assert.equal(await repo.registerKey(registration),"ALREADY_RECORDED");
  assert.equal((await repo.listTrustedKeys()).length,1);
  const other={...key,keyId:"key-v2",publicKeyPem:generateKeyPairSync("ed25519").publicKey.export({type:"spki",format:"pem"}).toString()};
  await assert.rejects(()=>repo.registerKey({...registration,key:other}),/TRUST_KEY/);
  assert.equal(await repo.consume({issuer:key.issuer,keyId:key.keyId,nonce:"abcdefghijklmnopqrstuv",
   expiresAt:"2026-12-30T08:10:00.000Z",executionId:"exec-a"}),"CONSUMED");
  assert.equal(await repo.consume({issuer:key.issuer,keyId:key.keyId,nonce:"abcdefghijklmnopqrstuv",
   expiresAt:"2026-12-30T08:10:00.000Z",executionId:"exec-a"}),"REPLAY");
  const concurrent = await Promise.all([1,2].map(() => repo.consume({issuer:key.issuer,keyId:key.keyId,nonce:"zyxwvutsrqponmlkjihgfe",expiresAt:"2026-12-30T08:10:00.000Z",executionId:"exec-concurrent"})));
  assert.deepEqual(concurrent.sort(),["CONSUMED","REPLAY"]);
  const revocation={issuer:key.issuer,keyId:key.keyId,actorRef:"platform-security-reviewer",
   reason:"Synthetic key rotation",idempotencyKey:"revoke-1",eventId:"event-revoke-1",
   occurredAt:"2026-12-30T08:01:00.000Z"};
  assert.equal(await repo.revokeKey(revocation),"APPENDED");
  assert.equal(await repo.revokeKey(revocation),"ALREADY_RECORDED");
  assert.equal((await repo.listTrustedKeys()).length,0);
  assert.equal(await repo.registerKey(registration),"ALREADY_RECORDED");
  assert.equal((await repo.listTrustedKeys()).length,0);
  const visible=await transaction(appPool,tx=>tx.query("SELECT count(*)::int AS n FROM helixis_sandbox_runner_attestation_nonces"));
  assert.equal(visible.rows[0].n,1);
  await assert.rejects(()=>appPool.query("UPDATE helixis_sandbox_runner_keys SET key_id='x'"),e=>e.code==="42501");
  await assert.rejects(()=>appPool.query("DELETE FROM helixis_sandbox_runner_attestation_nonces"),e=>e.code==="42501");
  await assert.rejects(()=>admin.query("UPDATE helixis_sandbox_runner_keys SET key_id='x'"),e=>e.code==="P0001"&&/append-only/i.test(e.message));
  await assert.rejects(()=>admin.query("DELETE FROM helixis_sandbox_runner_key_events"),e=>e.code==="P0001"&&/append-only/i.test(e.message));
  await assert.rejects(()=>admin.query("DELETE FROM helixis_sandbox_runner_attestation_nonces"),e=>e.code==="P0001"&&/append-only/i.test(e.message));
 }finally{
  if(appPool)await appPool.end();
  await admin.query("DROP TABLE IF EXISTS helixis_sandbox_runner_attestation_nonces,helixis_sandbox_runner_key_events,helixis_sandbox_runner_keys CASCADE");
  await admin.query("DROP FUNCTION IF EXISTS helixis_reject_sandbox_trust_mutation() CASCADE");
  await admin.query(`DROP OWNED BY ${role}`);
  await admin.query(`DROP ROLE IF EXISTS ${role}`);
  await admin.end();
 }
});
