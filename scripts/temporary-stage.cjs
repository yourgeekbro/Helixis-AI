const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { Client } = require("pg");
const { PostgresSyntheticSubjectAccessRepository } = require("../.test-dist/lib/server/clinical/postgres-synthetic-subject-access.js");
const { PostgresOrganizationAccessRepository } = require("../.test-dist/lib/server/auth/postgres-organization-access-repository.js");
const { resolveSyntheticClinicalWorkspace } = require("../.test-dist/lib/server/clinical/synthetic-subject-access.js");
const { provisionSyntheticEvidence } = require("../.test-dist/lib/server/clinical/postgres-synthetic-evidence-provisioner.js");
const {PostgresSyntheticReviewRepository}=require("../.test-dist/lib/server/clinical/postgres-synthetic-review.js");
const {submitSyntheticReview}=require("../.test-dist/lib/server/clinical/synthetic-review.js");
const {importSyntheticSource}=require("../.test-dist/lib/server/integration/postgres-synthetic-source-import.js");
const {syntheticSourceContract:contract}=require("../.test-dist/lib/server/integration/synthetic-source-artifact.js");
const path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");
const {setTimeout: delay} = require("node:timers/promises");

async function until(check) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw Error("Timed out waiting for " + check);
}


test("Isolated production build with PostgreSQL and Chrome",{timeout:150000},async t=>{
  const cleanup=[];
  t.after(async()=>{
    let err;
    for(const fn of cleanup.reverse())try{await fn()}catch(e){err=e}
    if(err)throw err;
    console.log("Runner services stopped and temporary cluster removed");
  });
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  const {execFileSync:exec}=require("node:child_process");
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"helixis-"));
  cleanup.push(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bin=exec("pg_config",["--bindir"],{encoding:"utf8"}).trim();
  const cert=dir+"/cert.pem",key=dir+"/key.pem",cluster=dir+"/pg";
  exec("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost,IP:127.0.0.1"],{stdio:"ignore"});
  const pin=createHash("sha256").update(new (require("node:crypto").X509Certificate)(fs.readFileSync(cert)).publicKey.export({type:"spki",format:"der"})).digest("base64");
  exec(bin+"/initdb",["-D",cluster,"-U","postgres","--auth-local=trust","--auth-host=scram-sha-256"]);
  exec(bin+"/pg_ctl",["-D",cluster,"-l",dir+"/pg.log","-o","-h 127.0.0.1 -p 39473 -k "+dir+" -c ssl=on -c ssl_cert_file="+cert+" -c ssl_key_file="+key,"-w","start"]);
  cleanup.push(()=>exec(bin+"/pg_ctl",["-D",cluster,"-m","fast","stop"]));
  const client=new Client({host:dir,port:39473,user:"postgres",database:"postgres"});
  const role="helixis_synthetic_access_"+process.pid;
  const tenant="synthetic-tenant-"+randomUUID(), otherTenant="synthetic-tenant-"+randomUUID();
  const facility="facility-one", otherFacility="facility-two", membership="membership-one", otherMember="membership-other";
  const ref=()=> "synthetic-"+randomUUID();
  const active=ref(), unrelated=ref(), elsewhere=ref(), crossTenant=ref(), expired=ref(), revoked=ref(), future=ref(), retired=ref();
  const issuer="https://synthetic.test/"+randomUUID(), subject="synthetic-person", otherSubject="other-person";
  const cookie=randomBytes(32).toString("base64url"), sessionRef=randomUUID();
  const digest=createHash("sha256").update(cookie).digest("hex");
  const now=new Date(), earlier=new Date(now.getTime()-7200000), later=new Date(now.getTime()+7200000);
  const past=new Date(now.getTime()-3600000), futureAt=new Date(now.getTime()+3600000);
  const tx={query:(sql,params)=>client.query(sql,params)};
  const db={query:tx.query,transaction:async work=>work(tx)};
  const subjects=new PostgresSyntheticSubjectAccessRepository(db);
  const reviews=new PostgresSyntheticReviewRepository(db);
  const repo=new PostgresOrganizationAccessRepository(db);
  const query={tenantId:tenant,facilityId:facility,membershipId:membership,issuer,subject,sessionRef,opaqueCookie:cookie};
  const session={sessionRef,revoked:false,principal:{issuer,subject,displayName:"Synthetic person",authenticatedAt:earlier.toISOString(),expiresAt:later.toISOString()}};
  const list=() => subjects.readAuthorizedCases(query);
  const setRuntime=()=>client.query("SET LOCAL ROLE "+role);
  const setAdmin=()=>client.query("RESET ROLE");
  async function makeCase(t,f,r,status="ACTIVE"){
    await client.query("INSERT INTO helixis_synthetic_clinical_subjects(tenant_id,facility_id,subject_ref,case_code,status) VALUES($1,$2,$3,'MEDICATION_RECONCILIATION_V1',$4)",[t,f,r,status]);
  }
  async function grant(t,f,r,m,start=past,end=later,revokedAt=null){
    await client.query("INSERT INTO helixis_synthetic_clinical_subject_grants(tenant_id,facility_id,subject_ref,membership_id,valid_from,expires_at,revoked_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[t,f,r,m,start,end,revokedAt]);
  }
  await client.connect();
  try {
    await client.query("BEGIN");
    for(const file of ["0001_review_decisions.sql","0002_clinical_evidence.sql","0003_claim_proofs.sql","0008_oidc_sessions.sql","0009_tenant_authorization.sql","0037_synthetic_clinical_subject_access.sql","0038_synthetic_evidence_publications.sql","0039_synthetic_review_events.sql","0024_durable_integration_onboarding_registry.sql","0025_institutional_connection_authorization_persistence.sql","0026_durable_source_receipts_import_events.sql","0029_enforce_source_receipt_authorization_binding.sql","0040_synthetic_import_publications.sql"])
      await client.query(fs.readFileSync("db/migrations/"+file,"utf8"));
    await client.query("CREATE ROLE "+role+" NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO "+role);
    await client.query("GRANT SELECT ON helixis_web_sessions,helixis_organizations,helixis_organization_facilities,helixis_organization_memberships,helixis_organization_roles,helixis_membership_roles,helixis_membership_facilities,helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants,helixis_synthetic_evidence_publications,helixis_synthetic_import_publications TO "+role);
    await client.query("GRANT SELECT, INSERT ON helixis_synthetic_review_events TO "+role);
    for(const t of [tenant,otherTenant]){
      await client.query("INSERT INTO helixis_organizations(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) VALUES($1,'Synthetic','HOSPITAL','ACTIVE',$2,$3,$4,$4)",[t,issuer,subject,now]);
      for(const f of [facility,otherFacility]) await client.query("INSERT INTO helixis_organization_facilities(tenant_id,facility_id,name,status,time_zone,created_at,updated_at) VALUES($1,$2,'Synthetic','ACTIVE','UTC',$3,$3)",[t,f,now]);
      for(const [m,s] of [[membership,subject],[otherMember,otherSubject]]){
        await client.query("INSERT INTO helixis_organization_memberships(tenant_id,membership_id,issuer,subject,status,created_at,updated_at) VALUES($1,$2,$3,$4,'ACTIVE',$5,$5)",[t,m,issuer,s,now]);
        for(const f of [facility,otherFacility]) await client.query("INSERT INTO helixis_membership_facilities VALUES($1,$2,$3)",[t,m,f]);
      }
      await client.query("INSERT INTO helixis_organization_roles(tenant_id,role_id,name,permissions,system_managed,status) VALUES($1,'clinician','Synthetic clinician',$2,false,'ACTIVE')",[t,["clinical.patient_context.read","clinical.evidence.read"]]);
      for(const m of [membership,otherMember]) await client.query("INSERT INTO helixis_membership_roles VALUES($1,$2,'clinician')",[t,m]);
    }
    await client.query("INSERT INTO helixis_web_sessions(session_ref,session_token_digest,issuer,subject,display_name,authenticated_at,token_expires_at,issued_at,expires_at,last_authenticated_at) VALUES($1,$2,$3,$4,'Synthetic person',$5,$6,$5,$6,$5)",[sessionRef,digest,issuer,subject,earlier,later]);
    for(const r of [active,unrelated,expired,revoked,future]) await makeCase(tenant,facility,r);
    await makeCase(tenant,facility,retired,"RETIRED");await makeCase(tenant,otherFacility,elsewhere);await makeCase(otherTenant,facility,crossTenant);
    await grant(tenant,facility,active,membership);await grant(tenant,facility,unrelated,otherMember);
    await grant(tenant,facility,expired,membership,earlier,past);
    await grant(tenant,facility,revoked,membership,past,later,now);
    await grant(tenant,facility,future,membership,futureAt,later);
    await grant(tenant,facility,retired,membership);
    await grant(tenant,otherFacility,elsewhere,membership);await grant(otherTenant,facility,crossTenant,membership);
    // Cross-facility foreign key mismatch is denied.
    await client.query("SAVEPOINT invalid_grant");
    await assert.rejects(()=>grant(tenant,otherFacility,active,otherMember),e=>e.code==="23503");
    await client.query("ROLLBACK TO SAVEPOINT invalid_grant");
    assert.equal((await client.query("SELECT has_table_privilege($1,'helixis_synthetic_clinical_subject_grants','INSERT') AS allowed",[role])).rows[0].allowed,false);
    await setRuntime();
    const unpublished=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:facility,subjectRef:active},{memberships:repo,roles:repo,subjects});
    assert.equal(unpublished.ok,true);assert.equal(unpublished.evidenceState,"UNPUBLISHED");assert.equal(unpublished.reconciliation,null);
    await setAdmin();
    const scope={tenantId:tenant,subjectRef:active,confirmation:"SYNTHETIC_ONLY"};
    // A real transaction adapter is required; this test runs inside a rollback-only fixture transaction.
    assert.equal(await provisionSyntheticEvidence(db,scope),"PUBLISHED");
    assert.equal(await provisionSyntheticEvidence(db,scope),"ALREADY_PUBLISHED");
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_medication_assertions WHERE tenant_id=$1 AND subject_ref=$2",[tenant,active])).rows[0].n,2);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_claim_proofs WHERE tenant_id=$1 AND subject_ref=$2",[tenant,active])).rows[0].n,1);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_claim_proof_assertions WHERE tenant_id=$1 AND subject_ref=$2",[tenant,active])).rows[0].n,2);
    await client.query("SAVEPOINT immutable_publication");
    await assert.rejects(()=>client.query("UPDATE helixis_synthetic_evidence_publications SET snapshot='{}' WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT immutable_publication");
    for (const table of ["helixis_evidence_sources","helixis_medication_assertions","helixis_evidence_coverage","helixis_claim_proofs","helixis_claim_proof_assertions"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,table])).rows[0].allowed,false);
    }
    for (const privilege of ["INSERT","UPDATE","DELETE","TRUNCATE"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,'helixis_synthetic_evidence_publications',$2) AS allowed",[role,privilege])).rows[0].allowed,false);
    }
    await setRuntime();
    await client.query("SELECT set_config('helixis.tenant_id','',true)");
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_clinical_subjects")).rowCount,0);
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_clinical_subject_grants")).rowCount,0);
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_evidence_publications")).rowCount,0);
    const expected=[{subjectRef:active,facilityId:facility,caseCode:"MEDICATION_RECONCILIATION_V1",canReadEvidence:true}];
    assert.deepEqual(await list(),expected);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,subjectRef:unrelated}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,subjectRef:elsewhere}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,subjectRef:crossTenant}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,membershipId:otherMember,subject:otherSubject}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,opaqueCookie:randomBytes(32).toString("base64url")}),[]);
    const actual=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:facility,subjectRef:active},{memberships:repo,roles:repo,subjects});
    assert.equal(actual.ok,true);assert.equal(actual.reconciliation.groups[0].assessment.state,"CONFLICTED");
    assert.equal(actual.evidenceState,"PUBLISHED");assert.equal(actual.proof.status,"CONFLICTED");
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:unrelated,includeEvidence:true})).length,0);
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:active,includeEvidence:false}))[0].publication,undefined);
    // Import through the real P73/P74/P77 tables into the separately granted other-facility case.
    await setAdmin();
    const registrationId="synthetic-local-registration",authorizationId="synthetic-local-authorization";
    await client.query("INSERT INTO helixis_integration_registrations VALUES($1,$2,$1,ARRAY[$3::text],$4,$5,$6,'SANDBOX',$7)",
      [tenant,registrationId,otherFacility,contract.publisherRef,contract.integrationRef,contract.connectorVersion,earlier]);
    await client.query("INSERT INTO helixis_integration_lifecycle_events VALUES($1,$2,'registered','REGISTERED',NULL,'REGISTERED',1,'synthetic-operator','register','fixture',$3,$4),($1,$2,'activated','ACTIVATE','REGISTERED','ACTIVE',2,'synthetic-operator','activate','fixture',$3,$4)",
      [tenant,registrationId,"a".repeat(64),earlier]);
    await client.query("INSERT INTO helixis_institution_connection_authorizations VALUES($1,$2,$3,$1,ARRAY[$4::text],$5,$6,$7,$8,'INSTITUTION_MANAGED',$9,$10,$11,$12,'synthetic-test-only','fixture','synthetic-operator',$11)",
      [tenant,authorizationId,registrationId,otherFacility,contract.publisherRef,contract.integrationRef,contract.connectorVersion,contract.artifactDigest,contract.credentialReference,contract.credentialVersion,earlier,later]);
    await client.query("INSERT INTO helixis_institution_connection_authorization_capabilities VALUES($1,$2,$3,ARRAY[$4::text],ARRAY[$5::text],ARRAY['INSTITUTION_MANAGED'])",
      [tenant,authorizationId,contract.capabilityId,contract.scope,contract.resourceType]);
    await client.query("INSERT INTO helixis_institution_connection_authorization_events VALUES($1,$2,'authorized','AUTHORIZED',NULL,'AUTHORIZED',1,'synthetic-operator','authorize','fixture',$3,$4)",
      [tenant,authorizationId,"a".repeat(64),earlier]);
    const operator=role+"_operator";
    await client.query("CREATE ROLE "+operator+" NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO "+operator);
    await client.query("GRANT SELECT,UPDATE ON helixis_synthetic_clinical_subjects TO "+operator);
    await client.query("GRANT SELECT ON helixis_organizations,helixis_organization_facilities,helixis_integration_registrations,helixis_integration_lifecycle_events,helixis_institution_connection_authorizations,helixis_institution_connection_authorization_capabilities,helixis_institution_connection_authorization_events TO "+operator);
    await client.query("GRANT SELECT,INSERT ON helixis_evidence_sources,helixis_medication_assertions,helixis_evidence_coverage,helixis_claim_proofs,helixis_claim_proof_assertions,helixis_synthetic_evidence_publications,helixis_source_receipts,helixis_import_events,helixis_synthetic_import_publications TO "+operator);
    const manual=ref(),rollbackCase=ref();
    await makeCase(tenant,otherFacility,manual);await makeCase(tenant,otherFacility,rollbackCase);
    await provisionSyntheticEvidence(db,{tenantId:tenant,subjectRef:manual,confirmation:"SYNTHETIC_ONLY"});
    // Savepoint adapter provides rollback within the enclosing test transaction.
    const atomicDb={query:tx.query,transaction:async work=>{await client.query("SAVEPOINT import_atomic");try{
      const result=await work(tx);await client.query("RELEASE SAVEPOINT import_atomic");return result;
    }catch(e){await client.query("ROLLBACK TO SAVEPOINT import_atomic");await client.query("RELEASE SAVEPOINT import_atomic");throw e;}}};
    const importInput={tenantId:tenant,facilityId:otherFacility,subjectRef:elsewhere,registrationId,authorizationId,confirmation:"ISOLATED_SYNTHETIC_DATABASE"};
    await client.query("SET LOCAL ROLE "+operator);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,confirmation:"PRODUCTION"}),/SCOPE_INVALID/);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,subjectRef:active}),/SUBJECT_DENIED/);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,authorizationId:"unknown"}),/CONNECTION_DENIED/);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,subjectRef:manual}),/PREEXISTING_DATA/);
    const failingDb={...atomicDb,transaction:work=>atomicDb.transaction(t=>work({query:(sql,params)=>{
      if(sql.startsWith("INSERT INTO public.helixis_synthetic_import_publications")) throw Error("injected link failure");
      return t.query(sql,params);
    }}))};
    await assert.rejects(()=>importSyntheticSource(failingDb,{...importInput,subjectRef:rollbackCase}),/injected link failure/);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_source_receipts")).rows[0].n,0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_synthetic_evidence_publications WHERE subject_ref=$1",[rollbackCase])).rows[0].n,0);
    const imported=await importSyntheticSource(atomicDb,importInput);
    assert.equal(imported.status,"IMPORTED");
    assert.deepEqual(await importSyntheticSource(atomicDb,importInput),{...imported,status:"ALREADY_IMPORTED"});
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_source_receipts")).rows[0].n,1);
    assert.deepEqual((await client.query("SELECT event_type FROM helixis_import_events ORDER BY sequence")).rows.map(r=>r.event_type),["RECEIPT_RECORDED","TRANSPORT_VALIDATION_PASSED","IMPORT_COMMITTED"]);
    await setAdmin();
    await client.query("SAVEPOINT immutable_import");
    await assert.rejects(()=>client.query("DELETE FROM helixis_synthetic_import_publications WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT immutable_import");
    for(const table of ["helixis_source_receipts","helixis_import_events","helixis_integration_registrations","helixis_institution_connection_authorizations"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,table])).rows[0].allowed,false);
    }
    await setRuntime();
    const importedCase=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:otherFacility,subjectRef:elsewhere},{memberships:repo,roles:repo,subjects});
    assert.equal(importedCase.ok,true);assert.equal(importedCase.proof.status,"CONFLICTED");
    assert.deepEqual(importedCase.importProvenance,{receiptId:imported.receiptId,importId:imported.importId,payloadDigest:imported.payloadDigest});
    assert.equal(importedCase.cases[0].importProvenance,undefined);
    assert.equal((await subjects.readAuthorizedCases({...query,facilityId:otherFacility,subjectRef:elsewhere,includeEvidence:false}))[0].importProvenance,undefined);
    await setAdmin();
    const {sandboxConsole}=require("../.test-dist/lib/server/integration/sandbox-console.js");
    const consoleRole=role+"_console";
    const setup=fs.readFileSync("db/staging/sandbox-console.sql","utf8");
    await client.query(setup.replaceAll("helixis_console",consoleRole));
    const denied=await client.query(`
      SELECT has_any_column_privilege($1,'helixis_synthetic_clinical_subjects','SELECT') AS subjects,
             has_any_column_privilege($1,'helixis_medication_assertions','SELECT') AS medications,
             has_column_privilege($1,'helixis_organization_memberships','invited_by_subject','SELECT') AS invitations,
             has_any_column_privilege($1,'helixis_integration_lifecycle_events','UPDATE') AS edits,
             has_table_privilege($1,'helixis_integration_lifecycle_events','DELETE') AS deletes
    `,[consoleRole]);
    assert.deepEqual(denied.rows[0],{subjects:false,medications:false,invitations:false,edits:false,deletes:false});
    // Mirror separate auth and console pools inside the rollback-only fixture.
    const consoleDb={transaction:work=>atomicDb.transaction(async connection=>{
      await client.query("SET LOCAL ROLE "+consoleRole);
      const result=await work(connection);
      await setRuntime();
      return result;
    })};
    const rights=["integration.registry.read","integration.sync.read","integration.audit.read","integration.registry.manage"];
    async function asConsole(perms){
      await setAdmin();
      await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,perms]);
      await setRuntime();
    }
    const runConsole=(cmd,f=otherFacility,token=cookie)=>sandboxConsole(session,token,tenant,f,{memberships:repo,roles:repo,database:consoleDb},cmd);

    await asConsole(rights);
    await setAdmin();
    const origin="https://127.0.0.1:39471";
    async function login(group,name){
      const password=randomBytes(24).toString("hex");
      await client.query("CREATE ROLE "+name+" LOGIN INHERIT PASSWORD '"+password+"' IN ROLE "+group);
      return "postgres://"+name+":"+password+"@127.0.0.1:39473/postgres?sslmode=verify-full&sslrootcert="+encodeURIComponent(cert);
    }
    const authUrl=await login(role,"synthetic_auth");
    const consoleUrl=await login(consoleRole,"synthetic_console");
    await client.query("COMMIT");
    console.log("Synthetic import committed in disposable PostgreSQL cluster");
    fs.cpSync(".next/static",".next/standalone/.next/static",{recursive:true});
    if(fs.existsSync("public"))fs.cpSync("public",".next/standalone/public",{recursive:true});
    const app=spawn(process.execPath,[".next/standalone/server.js"],{stdio:"inherit",env:{
      PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",
      HOSTNAME:"127.0.0.1",PORT:"39470",HELIXIS_APP_ORIGIN:origin,HELIXIS_DATABASE_URL:authUrl,
      HELIXIS_INTEGRATION_CONSOLE_DATABASE_URL:consoleUrl,HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY:randomBytes(32).toString("hex")}});
    cleanup.push(()=>{app.kill('SIGTERM')});
    await until(()=>fetch("http://127.0.0.1:39470/sign-in").then(r=>r.ok).catch(()=>false));
    const proxy=require("node:https").createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(req,res)=>{
      const upstream=require("node:http").request({hostname:"127.0.0.1",port:39470,path:req.url,method:req.method,
        headers:{...req.headers,"x-forwarded-proto":"https","x-forwarded-host":"127.0.0.1:39471","x-forwarded-port":"39471"}},response=>{
          res.writeHead(response.statusCode,response.headers);
          response.pipe(res);
        });
      upstream.on("error",()=>{res.writeHead(502);res.end()});
      req.pipe(upstream);
    });
    await new Promise(resolve=>proxy.listen(39471,"127.0.0.1",resolve));
    cleanup.push(()=>{proxy.close();proxy.closeAllConnections()});
    console.log("Standalone server ready behind loopback TLS proxy");
    function start(bin,args) {
    const child=spawn(bin,args,{stdio:"inherit",detached:true,env:{...process.env,NODE_ENV:"development",NEXT_TELEMETRY_DISABLED:"1"}});
    cleanup.push(()=>{try{if(child.pid) process.kill(-child.pid,"SIGTERM");}catch{}});
  }
  assert.equal(spawnSync("chromedriver",["--version"]).status,0,"ChromeDriver required");
  start("chromedriver",["--port=39472"]);
  const driver="http://127.0.0.1:39472";
  async function request(url,body,method=body?"POST":"GET"){
    const response=await fetch(driver+url,{signal:AbortSignal.timeout(15000),method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const {value}=await response.json();
    if(!response.ok) throw Error(value.message);
    return value;
  }
  await until(()=>request("/status").catch(()=>false));
  const {sessionId}=await request("/session",{capabilities:{alwaysMatch:{browserName:"chrome",
    "goog:chromeOptions":{args:["--headless=new","--ignore-certificate-errors-spki-list="+pin,"--disable-dev-shm-usage"]}}}});
  const call=(url,body,method)=>request("/session/"+sessionId+url,body,method);
  cleanup.push(()=>call("",undefined,"DELETE").catch(()=>{}));
  const run=script=>call("/execute/sync",{script:"return "+script,args:[]});
  const open=facility=>call("/url",{url:origin+"/integrations/"+tenant+"?facilityId="+facility});
  const text=()=>run("document.body.innerText");
  const buttons=()=>run("document.querySelectorAll('article button').length");
  const click=()=>run("document.querySelector('article button').click()");

    await until(()=>new Promise(resolve=>{
      require("node:https").get(origin+"/sign-in",{ca:fs.readFileSync(cert)},res=>{res.resume();resolve(true)}).on("error",()=>resolve(false));
    }));
    await open(otherFacility);
    assert.match(await run("location.pathname"),/^\/sign-in/);
    await call("/cookie",{cookie:{name:"__Host-helixis_session",value:cookie,secure:true,httpOnly:true,path:"/",sameSite:"Lax"}});
    await open(otherFacility);
    console.log((await text()).slice(0,450));
    assert.match(await text(),/IMPORT COMMITTED/i);
    await run("document.querySelector('summary').click()");
    assert.ok((await text()).includes(imported.receiptId));
    for(const [label,nextState] of [["Suspend","SUSPENDED"],["Resume","ACTIVE"]]){
      await run("(window.confirm=()=>true,true)");
      await until(async()=>{if((await text()).toLowerCase().includes(label.toLowerCase()+" registration"))return true;});
      await run("(window.clicked=false,window.confirm=()=>{window.clicked=true;return true},true)");
      await until(async()=>{await click();return run("window.clicked")});
      await until(async()=>await run("document.querySelector('article strong')?.textContent")==nextState);
      await open(otherFacility);
      assert.equal(await run("document.querySelector('article strong').textContent"),nextState);
      console.log("Verified persisted registration",nextState);
    }
    await open(facility);
    assert.match(await text(),/No supported medication sandbox registrations/i);
    assert.equal(await buttons(),0);
    assert.ok(!(await text()).includes(imported.receiptId));
    await client.query("UPDATE helixis_web_sessions SET revoked_at=now() WHERE session_ref=$1",[sessionRef]);
    await open(otherFacility);
    assert.equal(await run("location.pathname"),"/sign-in");
    console.log("Verified facility isolation and revoked session redirect");
  }finally{await client.end()}
});
