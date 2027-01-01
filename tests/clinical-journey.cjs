const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { Client } = require("pg");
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


test("Synthetic OIDC through clinician review and grant revocation",{timeout:420000},async t=>{
  const cleanup=[];
  t.after(async()=>{
    let err;
    for(const fn of cleanup.reverse())try{await fn()}catch(e){err=e}
    if(err)throw err;
    console.log("Runner services stopped and temporary cluster removed");
  });
  assert.equal(process.platform,"linux","Isolated Linux runner required");
  const {execFileSync:exec}=require("node:child_process");
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"helixis-"));
  cleanup.push(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const server=require("./helpers/build-clinical-fixture.cjs")(dir);
  const bin=exec("pg_config",["--bindir"],{encoding:"utf8"}).trim();
  const cert=dir+"/cert.pem",key=dir+"/key.pem",cluster=dir+"/pg";
  exec("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost,DNS:idp.test,IP:127.0.0.1"],{stdio:"ignore"});
  const pin=createHash("sha256").update(new (require("node:crypto").X509Certificate)(fs.readFileSync(cert)).publicKey.export({type:"spki",format:"der"})).digest("base64");
  exec(bin+"/initdb",["-D",cluster,"-U","postgres","--auth-local=trust","--auth-host=scram-sha-256"]);
  exec(bin+"/pg_ctl",["-D",cluster,"-l",dir+"/pg.log","-o","-h 127.0.0.1 -p 39473 -k "+dir+" -c ssl=on -c ssl_cert_file="+cert+" -c ssl_key_file="+key,"-w","start"]);
  cleanup.push(()=>exec(bin+"/pg_ctl",["-D",cluster,"-m","fast","stop"]));
  const client=new Client({host:dir,port:39473,user:"postgres",database:"postgres"});

  await client.connect();
  try {
    for(const m of require("../db/migrations/manifest.json").migrations)
      await client.query(fs.readFileSync("db/migrations/"+m.filename,"utf8"));
    console.log("Applied ordered migrations");
    const origin="https://127.0.0.1:39471", issuer="https://idp.test:39474", redirect=origin+"/api/auth/oidc/callback";
    const password=randomBytes(24).toString("hex");
    await client.query("CREATE ROLE stageauth LOGIN PASSWORD '"+password+"'");
    await client.query("GRANT USAGE ON SCHEMA public TO stageauth");
    await client.query("GRANT SELECT,INSERT,DELETE ON helixis_oidc_authorization_transactions TO stageauth");
    await client.query("GRANT SELECT,INSERT,UPDATE ON helixis_web_sessions TO stageauth");
    await client.query("GRANT SELECT,INSERT,UPDATE ON helixis_beta_mutation_limits TO stageauth");
    await client.query("GRANT SELECT,INSERT ON helixis_beta_onboarding_keys TO stageauth");
    await client.query("GRANT SELECT,INSERT ON helixis_organizations,helixis_organization_memberships,helixis_organization_roles,helixis_membership_roles,helixis_organization_access_events TO stageauth");
    await client.query("GRANT SELECT ON helixis_membership_facilities,helixis_organization_facilities TO stageauth");
    await client.query("GRANT INSERT ON helixis_platform_organization_review_queue TO stageauth");
    await client.query("GRANT SELECT ON helixis_oidc_provider_registrations TO stageauth");
    const scoped=redirect+"/stage-institution/demo";
    await client.query("GRANT EXECUTE ON FUNCTION public.helixis_list_session_organizations(uuid,text) TO stageauth");
    await client.query("GRANT SELECT ON helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants,helixis_synthetic_evidence_publications,helixis_synthetic_import_publications,helixis_synthetic_catalogue_publications TO stageauth");
    await client.query("GRANT SELECT,INSERT ON helixis_synthetic_review_events,helixis_synthetic_catalogue_review_events TO stageauth");
    await client.query("GRANT DELETE ON helixis_membership_roles TO stageauth");
    const authUrl="postgres://stageauth:"+password+"@127.0.0.1:39473/postgres?sslmode=verify-full&sslrootcert="+encodeURIComponent(cert);
    const crypto=require("node:crypto");
    const {privateKey,publicKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
    const unrelated=crypto.generateKeyPairSync("rsa",{modulusLength:2048}).privateKey;
    const encode=obj=>Buffer.from(JSON.stringify(obj)).toString("base64url");
    let steppedUp=false, person="owner", exchanges=0, jwks=0;
    const pending=new Map();
    const idp=require("node:https").createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},async(req,res)=>{
      const {pathname,searchParams:q}=new URL(req.url,issuer);
      console.log("Synthetic issuer",pathname);
      const json=data=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data))};
      if(pathname==="/.well-known/openid-configuration")return json({issuer,authorization_endpoint:issuer+"/authorize",
        token_endpoint:issuer+"/token",jwks_uri:issuer+"/keys",response_types_supported:["code"],subject_types_supported:["public"],
        grant_types_supported:["authorization_code"],id_token_signing_alg_values_supported:["RS256"],
        token_endpoint_auth_methods_supported:["none"],code_challenge_methods_supported:["S256"]});
      if(pathname==="/keys"){jwks++;return json({keys:[{...publicKey.export({format:"jwk"}),kid:"stage",alg:"RS256",use:"sig"}]})}
      if(pathname==="/authorize"&&[redirect,scoped].includes(q.get("redirect_uri"))&&q.get("client_id")==="demo"&&q.get("code_challenge_method")==="S256"&&q.get("nonce")){
        const code=randomUUID();
        pending.set(code,{q,person});
        res.writeHead(302,{Location:q.get("redirect_uri")+"?"+new URLSearchParams({state:q.get("state"),code})});return res.end();
      }
      if(pathname==="/token"){
        let data="";for await(const chunk of req)data+=chunk;
        const form=new URLSearchParams(data),code=form.get("code"),record=pending.get(code);
        pending.delete(code);
        if(record&&form.get("client_id")==="demo"&&form.get("redirect_uri")===record.q.get("redirect_uri")&&
          createHash("sha256").update(form.get("code_verifier")||"").digest("base64url")===record.q.get("code_challenge")){
          exchanges++;
          const now=Math.floor(Date.now()/1000),sub=record.person;
          const token=encode({alg:"RS256",kid:"stage"})+"."+encode({iss:issuer,sub,aud:"demo",iat:now,exp:now+1800,auth_time:now,amr:(sub.startsWith("admin")||(sub==="clinician"&&steppedUp))?["otp"]:[],
            nonce:record.q.get("nonce"),email:sub+"@synthetic.test",email_verified:sub!=="unverified",name:"Synthetic "+sub});
          return json({token_type:"Bearer",access_token:randomUUID(),expires_in:1800,id_token:token+"."+crypto.sign("RSA-SHA256",Buffer.from(token),sub==="untrusted"?unrelated:privateKey).toString("base64url")});
        }
      }
      res.writeHead(400);res.end();
    });
    await new Promise(resolve=>idp.listen(39474,"127.0.0.1",resolve));
    cleanup.push(()=>{idp.close();idp.closeAllConnections()});
    const app=spawn(process.execPath,[server],{stdio:"inherit",env:{
      PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",
      HOSTNAME:"127.0.0.1",PORT:"39470",HELIXIS_APP_ORIGIN:origin,HELIXIS_DATABASE_URL:authUrl,
      HELIXIS_OIDC_MFA_AMR_VALUES:"otp",NODE_EXTRA_CA_CERTS:cert,HELIXIS_OIDC_ISSUER_URL:issuer,HELIXIS_OIDC_CLIENT_ID:"demo",HELIXIS_OIDC_CLIENT_AUTH_METHOD:"none",HELIXIS_OIDC_REDIRECT_URI:redirect,HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY:randomBytes(32).toString("hex")}});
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
    "goog:chromeOptions":{args:["--headless=new","--host-resolver-rules=MAP idp.test 127.0.0.1","--no-proxy-server","--ignore-certificate-errors-spki-list="+pin,"--disable-dev-shm-usage"]}}}});
  const call=(url,body,method)=>request("/session/"+sessionId+url,body,method);
  cleanup.push(()=>call("",undefined,"DELETE").catch(()=>{}));
  const run=script=>call("/execute/sync",{script:"return "+script,args:[]});

  const open=route=>call("/url",{url:origin+route});
  const api=(route,method="GET",body)=>call("/execute/async",{script:"const done=arguments[3];fetch(arguments[0],{method:arguments[1],headers:{'Content-Type':'application/json'},body:arguments[2]?JSON.stringify(arguments[2]):undefined}).then(async r=>done({status:r.status,data:await r.json().catch(()=>null)})).catch(()=>done({status:0}))",args:[route,method,body||null]});
  const login=async (name,suffix="")=>{
    person=name;
    await open("/api/auth/oidc/start"+suffix);
    console.log("Sign-in result",name,await run("location.pathname"));
    assert.equal(await run("location.pathname"),"/dashboard");
    const session=(await call("/cookie")).find(c=>c.name==="__Host-helixis_session");
    assert.ok(session?.secure&&session.httpOnly&&session.sameSite==="Lax");
    await open("/organization-onboarding");
    assert.equal(await run("location.pathname"),"/organization-onboarding");
  };
  const logout=async()=>{
    await api("/api/auth/logout","POST");
    await open("/organization-onboarding");
    assert.equal(await run("location.pathname"),"/sign-in");
    assert.equal((await client.query("SELECT count(*) FROM helixis_web_sessions WHERE revoked_at IS NULL")).rows[0].count,"0");
  };
  // Global sign-in and institutional application.
  await login("owner");
  await run("document.querySelector('[name=name]').value='Synthetic Hospital'");
  await run("document.querySelector('[name=type]').value='HOSPITAL'");
  await run("document.querySelector('form button').click()");
  await until(()=>run("!!document.querySelector('[role=status] code,[role=alert]')"));

  const tenant=await run("document.querySelector('[role=status] code')?.textContent");
  assert.ok(tenant);
  const route="/api/organizations/"+tenant+"/onboarding-status";
  const status=await api(route);
  assert.equal(status.status,200);
  assert.equal(status.data.organization.status,"PENDING_REVIEW");
  assert.equal((await client.query("SELECT 1 FROM helixis_platform_organization_review_queue WHERE tenant_id=$1 AND owner_subject='owner'",[tenant])).rowCount,1);
  console.log("Owner status and independent review queue verified");
  await logout();
  await login("other");
  assert.equal((await api(route)).status,404);
  await logout();
  await login("unverified");
  assert.equal(await run("document.querySelector('[name=name]')===null"),true);
  assert.equal((await api("/api/organizations","POST",{name:"Blocked Hospital",type:"HOSPITAL"})).status,403);
  await logout();
  assert.equal(exchanges,3);
  assert.equal((await client.query("SELECT count(*) FROM helixis_organizations")).rows[0].count,"1");
  console.log("Verified isolation, unverified identity denial, logout and PKCE",exchanges,"exchanges, JWKS requests",jwks);
  await client.query("INSERT INTO helixis_organizations(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) VALUES ('stage-institution','Synthetic Network','HOSPITAL','ACTIVE',$1,'institution-owner',now(),now())",[issuer]);
  await client.query("INSERT INTO helixis_oidc_provider_registrations(tenant_id,provider_id,display_name,status,issuer_url,client_id,redirect_uri,client_authentication) VALUES ('stage-institution','demo','Synthetic SSO','DISABLED',$1,'demo',$2,'none')",[issuer,scoped]);
  // Independent provider administration and scoped sign-in.
  const suffix="/stage-institution/demo";
  assert.equal((await api("/api/auth/oidc/start"+suffix)).status,404);
  await client.query("GRANT UPDATE(status,version,updated_at) ON helixis_oidc_provider_registrations TO stageauth");
  await client.query("GRANT SELECT ON helixis_oidc_provider_registration_events TO stageauth");
  await client.query("GRANT UPDATE(updated_at) ON helixis_organization_memberships TO stageauth");
  await client.query("INSERT INTO helixis_organization_roles(tenant_id,role_id,name,permissions,system_managed,status) VALUES('stage-institution','admin','SSO Admin',ARRAY['organization.identity_providers.manage'],false,'ACTIVE')");
  for(const name of ['admin-one','admin-two']){
    await client.query("INSERT INTO helixis_organization_memberships(tenant_id,membership_id,issuer,subject,status,created_at,updated_at) VALUES('stage-institution',$1,$2,$1,'ACTIVE',now(),now())",[name,issuer]);
    await client.query("INSERT INTO helixis_membership_roles(tenant_id,membership_id,role_id) VALUES('stage-institution',$1,'admin')",[name]);
  }
  const manage=async(action,expectedVersion)=>{
    const result=await api("/api/organizations/stage-institution/identity-providers/demo","POST",{action,expectedVersion,rationale:"Independent synthetic staging review"});
    console.log(action,result.status,result.data?.error||result.data?.data?.status);
    return result;
  };
  await login("admin-one");
  assert.equal((await manage("request-enable",1)).status,200);
  assert.equal((await manage("approve-enable",2)).data.error,"SELF_APPROVAL_DENIED");
  await logout();
  await login("admin-two");
  assert.equal((await manage("approve-enable",2)).status,200);
  await logout();
  assert.equal((await api("/api/auth/oidc/start/"+tenant+"/demo")).status,404);
  await login("institution-owner",suffix);
  assert.equal((await api(route)).status,404);
  await logout();
  assert.equal(exchanges,6);
  console.log("Scoped OIDC route, disabled and wrong tenant checks passed");
  assert.ok(jwks>0);
  person="untrusted";
  const sessions=async()=>Number((await client.query("SELECT count(*) FROM helixis_web_sessions")).rows[0].count);
  const before=await sessions();
  await open("/api/auth/oidc/start");
  assert.equal(await run("location.pathname"),"/sign-in");
  assert.equal(await sessions(),before);
  await open("/api/auth/oidc/start"+suffix);
  assert.equal(await run("location.pathname"),"/sign-in");
  assert.equal(await sessions(),before);
  assert.equal(exchanges,8);
  console.log("Untrusted signatures rejected by both callbacks, no sessions issued");
  await client.query("GRANT SELECT ON helixis_platform_operators TO stageauth");
  await client.query("GRANT SELECT,DELETE ON helixis_platform_organization_review_queue TO stageauth");
  await client.query("GRANT SELECT,INSERT ON helixis_platform_organization_review_events TO stageauth");
  await client.query("GRANT UPDATE(status,review_decision,review_reason,reviewed_at,reviewed_by_issuer,reviewed_by_subject,updated_at) ON helixis_organizations TO stageauth");
  await client.query("GRANT INSERT ON helixis_organization_facilities,helixis_membership_facilities TO stageauth");
  await client.query("GRANT UPDATE(status) ON helixis_organization_facilities,helixis_organization_roles TO stageauth");
  await client.query("GRANT SELECT,INSERT ON helixis_organization_invitations,helixis_invitation_roles,helixis_invitation_facilities TO stageauth");
  await client.query("GRANT UPDATE(status,accepted_at,accepted_issuer,accepted_subject) ON helixis_organization_invitations TO stageauth");
  await client.query("INSERT INTO helixis_platform_operators(issuer,subject,status) VALUES ($1,'reviewer','ACTIVE')",[issuer]);
  const post=async(path,body,expected)=>{
    const r=await api(path,"POST",body);
    console.log(path.split("/").pop(),r.status,r.data?.error||"");
    assert.equal(r.status,expected);
    return r.data;
  };
  // Approve the new hospital, then provision its first clinician.
  const review="/api/platform/organizations/"+tenant+"/review",org="/api/organizations/"+tenant;
  const decision={decision:"APPROVE",reason:"Independent synthetic hospital review"};
  const facility={name:"Synthetic Ward",timeZone:"Asia/Karachi"};
  await login("owner");
  await post(review,decision,403);
  await post(org+"/facilities",facility,403);
  await logout();
  await login("reviewer");
  await post(review,decision,200);
  await post(review,decision,409);
  assert.equal((await client.query("SELECT 1 FROM helixis_platform_organization_review_queue WHERE tenant_id=$1",[tenant])).rowCount,0);
  assert.equal((await client.query("SELECT 1 FROM helixis_platform_organization_review_events WHERE tenant_id=$1 AND actor_subject='reviewer' AND event_type='ORGANIZATION_APPROVED'",[tenant])).rowCount,1);
  await logout();
  await login("owner");
  assert.equal((await api(route)).data.organization.status,"ACTIVE");
  const ward=(await post(org+"/facilities",facility,201)).facility.facilityId;
  assert.ok(ward);
  const invitation=await post(org+"/invitations",{email:"clinician@synthetic.test",roleIds:["clinician"],facilityIds:[ward]},201);
  const accept=org+"/invitations/accept",body={token:invitation.token};
  assert.ok(body.token);
  await logout();
  await login("other");
  await post(accept,body,403);
  await logout();
  await login("clinician");
  const membership=(await post(accept,body,200)).membership;
  assert.equal(membership.status,"ACTIVE");
  assert.deepEqual(membership.roleIds,["clinician"]);
  assert.deepEqual(membership.facilityIds,[ward]);
  await post(accept,body,409);
  await post(org+"/facilities",facility,403);
  await logout();
  await login("clinician");
  const dbMembership=await client.query("SELECT m.status,r.role_id,f.facility_id FROM helixis_organization_memberships m JOIN helixis_membership_roles r USING(tenant_id,membership_id) JOIN helixis_membership_facilities f USING(tenant_id,membership_id) WHERE m.tenant_id=$1 AND m.subject='clinician'",[tenant]);
  assert.deepEqual(dbMembership.rows,[{status:"ACTIVE",role_id:"clinician",facility_id:ward}]);
  await logout();
  console.log("Institution approval, activation, facility assignment, invitation and durable clinician membership verified");
  // Publish with a separate role. Browser credentials cannot provision data.
  const {provisionSyntheticEvidence}=require("../.test-dist/lib/server/clinical/postgres-synthetic-evidence-provisioner.js");
  const subjectRef="synthetic-"+randomUUID(),otherRef="synthetic-"+randomUUID();
  const mid=membership.membershipId;
  const list="/clinical/"+tenant+"?facilityId="+ward;
  const caseUrl=list+"&subjectRef="+subjectRef;
  const brief=caseUrl.replace("?","/encounter?");
  const reviewPath="/api/clinical/"+tenant+"/synthetic-review";
  const cmd={facilityId:ward,subjectRef,requestId:randomUUID(),outcome:"ACKNOWLEDGED",rationaleCode:"CONFLICTING_SOURCES"};
  const page=()=>run("document.body.innerText");
  const see=async pattern=>{
    const text=await page();
    assert.match(text,pattern);
  };
  const follow=async href=>{
    assert.ok(await run("Array.from(document.links).some(a=>a.getAttribute('href')==="+JSON.stringify(href)+")"));
    await run("Array.from(document.links).find(a=>a.getAttribute('href')==="+JSON.stringify(href)+").click()");
    await until(()=>run("location.pathname+location.search==="+JSON.stringify(href)));
  };
  const events=async()=> (await client.query("SELECT request_id,actor_subject,membership_id,facility_id,outcome,rationale_code,proof_id FROM helixis_synthetic_review_events WHERE tenant_id=$1 AND subject_ref=$2",[tenant,subjectRef])).rows;
  for(const ref of [subjectRef,otherRef])
    await client.query("INSERT INTO helixis_synthetic_clinical_subjects(tenant_id,facility_id,subject_ref,case_code,status) VALUES($1,$2,$3,'MEDICATION_RECONCILIATION_V1','ACTIVE')",[tenant,ward,ref]);
  await login("clinician");
  await open("/dashboard?tenantId="+tenant);
  await see(/Synthetic clinical workspace/i);
  await follow(list);
  await see(/No active synthetic case grants/i);
  await open(caseUrl);
  await see(/Clinical access not established/i);
  await client.query("INSERT INTO helixis_synthetic_clinical_subject_grants(tenant_id,facility_id,subject_ref,membership_id,valid_from,expires_at) VALUES($1,$2,$3,$4,now()-interval '1 minute',now()+interval '1 hour')",[tenant,ward,subjectRef,mid]);
  await open(list);
  await see(/Assigned synthetic cases/i);
  await see(/Awaiting publication/i);
  await see(/Synthetic Ward/i);
  await call("/window/rect",{width:390,height:844});
  const fits=async()=>assert.equal(await run("document.documentElement.scrollWidth<=window.innerWidth"),true);
  await fits();
  const field=await call("/element",{using:"css selector",value:"input[type=search]"});
  const fieldId=field["element-6066-11e4-a52e-4f735466cecf"];
  await call("/element/"+fieldId+"/value",{text:"no-such-case"});
  await until(async()=>/No matching cases/.test(await page()));
  await run("document.querySelector('main button').click()");
  await until(async()=> (await page()).includes(subjectRef));
  assert.ok(!(await page()).includes(otherRef));
  await follow(caseUrl);
  await see(/Synthetic evidence not published/i);
  await open(list+"&subjectRef="+otherRef);
  await see(/Clinical access not established/i);
  console.log("Assigned facility, grant isolation and unpublished case verified");
  await client.query("CREATE ROLE stagepublisher NOLOGIN NOSUPERUSER NOBYPASSRLS");
  await client.query("GRANT USAGE ON SCHEMA public TO stagepublisher");
  await client.query("GRANT SELECT,INSERT,UPDATE ON helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants TO stagepublisher");
  await client.query("GRANT SELECT ON helixis_organizations,helixis_organization_facilities,helixis_organization_memberships,helixis_membership_roles,helixis_organization_roles,helixis_membership_facilities TO stagepublisher");
  await client.query("GRANT SELECT,INSERT ON helixis_evidence_sources,helixis_medication_assertions,helixis_evidence_coverage,helixis_claim_proofs,helixis_claim_proof_assertions,helixis_synthetic_evidence_publications,helixis_synthetic_catalogue_publications,helixis_synthetic_catalogue_proof_links,helixis_synthetic_catalogue_grant_events TO stagepublisher");
  const db={transaction:async work=>{
    await client.query("BEGIN");
    try{
      await client.query("SET LOCAL ROLE stagepublisher");
      const result=await work(client);
      await client.query("COMMIT");return result;
    }catch(e){await client.query("ROLLBACK");throw e}
  }};
  assert.equal(await provisionSyntheticEvidence(db,{tenantId:tenant,subjectRef,confirmation:"SYNTHETIC_ONLY"}),"PUBLISHED");
  const snapshot=async()=> (await client.query("SELECT * FROM helixis_synthetic_evidence_publications WHERE tenant_id=$1 AND subject_ref=$2",[tenant,subjectRef])).rows;
  const original=await snapshot();
  assert.equal(original.length,1);
  await open(list);
  await see(/Published/);
  assert.equal((await page()).includes("To review"),false);
  assert.equal((await page()).includes("Metformin"),false);
  await follow(caseUrl);
  await fits();
  await run("document.querySelector('tbody summary').click()");
  await see(/Effective from/i);
  await see(/Metformin 500 mg/i);
  await see(/Evidence state: CONFLICTED/i);
  await see(/Stored claim proof: CONFLICTED/i);
  assert.deepEqual((await run("Array.from(document.querySelectorAll('tbody tr'),r=>r.cells[1].textContent)")).sort(),["ACTIVE","STOPPED"]);
  await follow(brief);
  await see(/Encounter evidence brief/i);
  await see(/Conflicting reports/i);
  await see(/Source timeline/i);
  await see(/Coverage by source/i);
  await see(/Unproven/i);
  await fits();
  await call("/window/rect",{width:1320,height:900});
  await fits();
  console.log("Case search, source disclosure and compact layout verified");
  console.log("Evidence, conflicting medication reports, stored proof and encounter brief verified");
  assert.equal((await post(reviewPath,cmd,403)).result,"DENIED");
  await logout();
  await login("owner");
  // The same clinician needs explicit reviewer permission and fresh MFA.
  const changed=await api(org+"/memberships/"+mid+"/roles","PATCH",{roleIds:["clinician","clinical-reviewer"]});
  console.log("Reviewer assignment",changed.status,changed.data?.error);
  assert.equal(changed.status,200);
  await logout();
  await login("clinician");
  assert.equal((await post(reviewPath,cmd,403)).result,"STEP_UP_REQUIRED");
  assert.equal((await events()).length,0);
  await logout();
  steppedUp=true;
  await login("clinician");
  await open(list);
  await see(/To review/i);
  await run("Array.from(document.querySelectorAll('main select option')).find(o=>o.textContent==='To review').selected=true");
  await run("document.querySelector('main select').dispatchEvent(new Event('change',{bubbles:true}))");
  await follow(caseUrl);
  await see(/Record a synthetic evidence assessment/i);
  await run("document.querySelector('form.synthetic-evidence-group button').click()");
  await until(async()=>/immutable synthetic assessment is recorded|review not recorded|outcome unavailable/i.test(await page()));
  await see(/immutable synthetic assessment is recorded/i);
  const saved=await events();
  assert.equal(saved.length,1);
  const row=saved[0];
  assert.deepEqual(row,{request_id:row.request_id,actor_subject:"clinician",membership_id:mid,facility_id:ward,outcome:"ACKNOWLEDGED",rationale_code:"CONFLICTING_SOURCES",proof_id:"synthetic-medication-proof-v1"});
  assert.equal((await post(reviewPath,{...cmd,requestId:row.request_id},200)).result,"REPLAYED");
  assert.equal((await post(reviewPath,cmd,409)).result,"CONFLICT");
  await logout();
  await login("clinician");
  await open(list);
  await see(/Reviewed/i);
  await follow(caseUrl);
  await see(/immutable synthetic assessment is recorded/i);
  await see(/Stored claim proof: CONFLICTED/i);
  assert.equal(await run("document.querySelector('form.synthetic-evidence-group')===null"),true);
  assert.deepEqual(await snapshot(),original);
  console.log("MFA-gated browser review, idempotency, conflict and unchanged evidence verified");
  await client.query("UPDATE helixis_synthetic_clinical_subject_grants SET revoked_at=now() WHERE tenant_id=$1 AND subject_ref=$2",[tenant,subjectRef]);
  await open(caseUrl);
  await see(/Clinical access not established/i);
  await open(brief);
  await see(/Encounter brief unavailable/i);
  await post(reviewPath,cmd,403);
  assert.deepEqual(await events(),saved);
  // Published V2 evidence requires its own explicit grant independently of V1.
  const {provisionSyntheticCatalogueCase,assignSyntheticCatalogueCase,revokeSyntheticCatalogueCase}=require("../.test-dist/lib/server/clinical/postgres-synthetic-catalogue-provisioner.js");
  const v2Ref="synthetic-"+randomUUID(),v2Case=list+"&subjectRef="+v2Ref;
  const v2Brief="/clinical/"+tenant+"/encounter?facilityId="+ward+"&subjectRef="+v2Ref;
  const catalogueScope={tenantId:tenant,facilityId:ward,subjectRef:v2Ref,caseCode:"MEDICATION_CATALOGUE_V2:CAT-28",
    operatorRef:"synthetic-stage-operator",confirmation:"ISOLATED_SYNTHETIC_DATABASE"};
  assert.equal(await provisionSyntheticCatalogueCase(db,catalogueScope),"PUBLISHED");
  await open(v2Case);await see(/Clinical access not established/i);
  assert.equal(await assignSyntheticCatalogueCase(db,{...catalogueScope,membershipId:mid,expiresAt:new Date(Date.now()+3600000).toISOString()}),"ASSIGNED");
  await open(list);await see(/CAT-28/);await follow(v2Case);
  await see(/Stored claim proof: CONFLICTED/i);await see(/Stored claim proof: PROVEN/i);
  await see(/Catalogue source evidence and stored claim proofs are immutable/i);
  await run("Array.from(document.querySelectorAll('[data-evidence-inspection],[data-proof-inspection]')).forEach(d=>d.open=true)");
  await see(/Inspect medication-specific coverage and timing/i);
  await see(/Inspect stored proof checks and citations/i);
  await see(/Declared source coverage complete: Passed/i);
  await see(/Scoped support: Established by supplied evidence/i);
  await see(/Scoped support: Not established/i);

  assert.equal(await run("document.querySelectorAll('[data-catalogue-review-form]').length"),2);
  assert.equal((await post(reviewPath,{...cmd,subjectRef:v2Ref},403)).result,"DENIED");
  const catalogueReviewPath="/api/clinical/"+tenant+"/catalogue-review";
  const v2snapshot=async()=> (await client.query("SELECT snapshot FROM helixis_synthetic_catalogue_publications WHERE tenant_id=$1 AND subject_ref=$2",[tenant,v2Ref])).rows;
  const v2Original=await v2snapshot();
  await run("document.querySelector('[data-catalogue-review-form] button').click()");
  await until(async()=>/Revision 1 · ACKNOWLEDGED/.test(await page()));
  const firstReview=(await client.query("SELECT proof_id,request_id FROM helixis_synthetic_catalogue_review_events WHERE tenant_id=$1 AND subject_ref=$2",[tenant,v2Ref])).rows[0];
  assert.equal(firstReview.proof_id,"CAT-28-g1-claim-proof-v2");
  const correction={facilityId:ward,subjectRef:v2Ref,proofId:firstReview.proof_id,requestId:randomUUID(),supersedesRequestId:firstReview.request_id,
    outcome:"CORRECTION_PROPOSED",rationaleCode:"SOURCE_ASSERTION_DISPUTED",correctionAssertionId:"CAT-28-g1-a1",proposedStatus:"STOPPED"};
  assert.equal((await post(catalogueReviewPath,correction,201)).result,"CREATED");
  assert.equal((await post(catalogueReviewPath,correction,200)).result,"REPLAYED");
  await open(v2Case);await see(/Revision 2 · CORRECTION PROPOSED/i);
  await follow(v2Brief);await see(/Encounter evidence brief/i);await see(/Claim proof · CONFLICTED/i);await see(/Claim proof · PROVEN/i);
  await see(/Your latest assessment: CORRECTION PROPOSED/i);
  assert.deepEqual(await v2snapshot(),v2Original);
  assert.equal(await revokeSyntheticCatalogueCase(db,{...catalogueScope,membershipId:mid}),"REVOKED");
  assert.equal((await post(catalogueReviewPath,correction,403)).result,"DENIED");
  await open(v2Case);await see(/Clinical access not established/i);
  await open(v2Brief);await see(/Encounter brief unavailable/i);
  await logout();
  console.log("V1 and V2 grant revocation blocked the case and encounter. The V2 evidence remained read-only.");
  }finally{await client.end()}
});
