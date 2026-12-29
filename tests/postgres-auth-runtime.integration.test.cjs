const test=require("node:test");
const assert=require("node:assert/strict");
const {Pool}=require("pg");
const fs=require("node:fs");
const {randomBytes,createHash}=require("node:crypto");
const {PostgresAuthRepository,Aes256GcmTransactionProtector}=require("../.test-dist/lib/server/auth/postgres-auth-repository.js");
const databaseUrl=process.env.HELIXIS_TEST_DATABASE_URL;
const sha=value=>createHash("sha256").update(value,"utf8").digest("hex");

test("PostgreSQL OIDC transactions are encrypted, one-time and web sessions are opaque/revocable",{skip:!databaseUrl},async()=>{
 const admin=new Pool({connectionString:databaseUrl,max:6});
 const role="helixis_auth_"+process.pid;
 const password=randomBytes(24).toString("hex");
 let appPool;
 async function transaction(pool,work){
  const connection=await pool.connect();
  try{
   await connection.query("BEGIN");
   const result=await work({async query(sql,parameters=[]){const r=await connection.query(sql,parameters);return{rows:r.rows};}});
   await connection.query("COMMIT");return result;
  }catch(error){await connection.query("ROLLBACK");throw error;}
  finally{connection.release();}
 }
 try{
  await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  await admin.query(fs.readFileSync("db/migrations/0008_oidc_sessions.sql","utf8"));
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await admin.query(`GRANT SELECT,INSERT,DELETE ON helixis_oidc_authorization_transactions TO ${role}`);
  await admin.query(`GRANT SELECT,INSERT ON helixis_web_sessions TO ${role}`);
  await admin.query(`GRANT UPDATE (revoked_at) ON helixis_web_sessions TO ${role}`);
  const appUrl=new URL(databaseUrl);appUrl.username=role;appUrl.password=password;
  appPool=new Pool({connectionString:appUrl.toString(),max:6});
  const database={
   query:async(sql,parameters=[])=>{const r=await appPool.query(sql,parameters);return{rows:r.rows};},
   transaction:work=>transaction(appPool,work),
  };
  const repository=new PostgresAuthRepository(database,new Aes256GcmTransactionProtector("c".repeat(64)));
  const nonce="unique-test-only-nonce";
  const verifier="unique-test-only-pkce-verifier";
  const stateDigest=sha("unique-test-state");
  const tx={
   stateDigest,nonceDigest:sha(nonce),nonce,pkceVerifier:verifier,
   redirectUri:"https://helixis.example.test/api/auth/oidc/callback",
   createdAt:"2026-12-30T09:00:00.000Z",expiresAt:"2026-12-30T09:05:00.000Z",
  };
  await repository.save(tx);
  const stored=await admin.query("SELECT sealed_transaction,nonce_digest FROM helixis_oidc_authorization_transactions WHERE state_digest=$1",[stateDigest]);
  assert.equal(stored.rows.length,1);
  assert.equal(stored.rows[0].sealed_transaction.includes(nonce),false);
  assert.equal(stored.rows[0].sealed_transaction.includes(verifier),false);
  assert.equal(stored.rows[0].nonce_digest,sha(nonce));

  const concurrent=await Promise.all(Array.from({length:8},()=>repository.consume(stateDigest,"2026-12-30T09:00:01.000Z")));
  assert.equal(concurrent.filter(Boolean).length,1);
  assert.equal(concurrent.filter(Boolean)[0].nonce,nonce);
  assert.equal(await repository.consume(stateDigest,"2026-12-30T09:00:02.000Z"),null);

  const expired={...tx,stateDigest:sha("expired-state"),nonce:"expired-nonce",nonceDigest:sha("expired-nonce"),
   pkceVerifier:"expired-pkce-verifier",createdAt:"2026-12-30T08:00:00.000Z",expiresAt:"2026-12-30T08:05:00.000Z"};
  await repository.save(expired);
  assert.equal(await repository.consume(expired.stateDigest,"2026-12-30T09:00:00.000Z"),null);

  const now=Date.now();
  const identity={
   issuer:"https://identity.example.test",subject:"subject-1",displayName:"Synthetic User",
   authenticatedAt:new Date(now-60000).toISOString(),expiresAt:new Date(now+3600000).toISOString(),
   email:"person@example.test",emailVerified:true,assuranceLevel:"urn:example:mfa",
   mfaAuthenticatedAt:new Date(now-60000).toISOString(),mfaMethod:"WEBAUTHN",
  };
  const issued=await repository.createSession(identity,7200);
  assert.equal(issued.session.principal.subject,"subject-1");
  assert.ok(Date.parse(issued.session.expiresAt)<=Date.parse(identity.expiresAt));
  assert.notEqual(issued.cookieValue,sha(issued.cookieValue));
  const digestRow=await admin.query("SELECT session_token_digest FROM helixis_web_sessions WHERE session_ref=$1",[issued.session.sessionRef]);
  assert.equal(digestRow.rows[0].session_token_digest,sha(issued.cookieValue));\n  assert.notEqual(digestRow.rows[0].session_token_digest,issued.cookieValue);
  const resolved=await repository.resolveSession(issued.cookieValue);
  assert.equal(resolved.principal.issuer,identity.issuer);
  assert.equal(resolved.principal.emailVerified,true);
  assert.equal(resolved.mfaMethod,"WEBAUTHN");
  await repository.revokeSession(issued.session.sessionRef);
  assert.equal(await repository.resolveSession(issued.cookieValue),null);

  const second=await repository.createSession({...identity,mfaAuthenticatedAt:undefined,mfaMethod:undefined},1800);
  await repository.revokeIdentitySessions({issuer:identity.issuer,subject:identity.subject});
  assert.equal(await repository.resolveSession(second.cookieValue),null);

  await assert.rejects(()=>appPool.query("UPDATE helixis_web_sessions SET issuer='tampered'"),e=>e.code==="42501");
  await assert.rejects(()=>appPool.query("UPDATE helixis_oidc_authorization_transactions SET redirect_uri='tampered'"),e=>e.code==="42501");
 }finally{
  if(appPool)await appPool.end();
  await admin.query("DROP TABLE IF EXISTS helixis_oidc_authorization_transactions,helixis_web_sessions CASCADE");
  await admin.query(`DROP OWNED BY ${role}`);
  await admin.query(`DROP ROLE IF EXISTS ${role}`);
  await admin.end();
 }
});
