const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { Client } = require("pg");
const path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");
const net = require("node:net");
const {setTimeout: delay} = require("node:timers/promises");

async function until(check) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw Error("Timed out waiting for " + check);
}


// Reserve distinct OS-selected loopback ports until each service starts. No shared
// fixed ports and no non-loopback listener. A bind error fails this run.
async function reservePort(){
  const listener=net.createServer();
  await new Promise((resolve,reject)=>{listener.once("error",reject);listener.listen(0,"127.0.0.1",resolve)});
  const port=listener.address().port;
  let closed=false;
  return {port,release:async()=>{if(!closed){closed=true;await new Promise((resolve,reject)=>listener.close(e=>e?reject(e):resolve()))}}};
}
function bind(server,port){
  return new Promise((resolve,reject)=>{server.once("error",reject);server.listen(port,"127.0.0.1",resolve)});
}
function closeServer(server){
  return new Promise((resolve,reject)=>{
    server.close(error=>error?reject(error):resolve());
    server.closeAllConnections();
  });
}
async function stopChild(child,group=false){
  const exited=()=>child.exitCode!==null||child.signalCode!==null;
  const send=signal=>{
    if(!child.pid)return;
    try{if(group)process.kill(-child.pid,signal);else if(!exited())child.kill(signal);}
    catch(error){if(error.code!=="ESRCH")throw error;}
  };
  send("SIGTERM");
  for(let i=0;i<50&&!exited();i++)await delay(100);
  if(!exited()){send("SIGKILL");for(let i=0;i<30&&!exited();i++)await delay(100);}
  assert.ok(!child.pid||exited(),"Temporary child process did not exit.");
}

test("Synthetic OIDC through all catalogue cases, clinician review, revocation and recovery",{timeout:420000},async t=>{
  const cleanup=[];
  let evidence=null;
  const started=Date.now();
  t.after(async()=>{
    let err;
    for(const fn of cleanup.reverse())try{await fn()}catch(e){err=e}
    if(err)throw err;
    console.log("Runner services stopped and temporary cluster removed");
    if(evidence && process.env.HELIXIS_STAGING_EVIDENCE_PATH){
      // Only fixed aggregate test results; never identifiers, payloads, backups,
      // credentials, URLs, raw logs, or screenshots.
      fs.writeFileSync(process.env.HELIXIS_STAGING_EVIDENCE_PATH,JSON.stringify({...evidence,
        runCommit:/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA||"")?process.env.GITHUB_SHA:"local",
        elapsedSeconds:Math.ceil((Date.now()-started)/1000),temporaryServicesCleaned:true},null,2)+"\n",{mode:0o600,flag:"wx"});
    }
  });
  assert.equal(process.platform,"linux","Isolated Linux runner required");
  const {execFileSync:exec}=require("node:child_process");
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"helixis-"));
  cleanup.push(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const server=require("./helpers/build-clinical-fixture.cjs")(dir);
  const ports={};
  for(const name of ["app","proxy","driver","db","idp"]){
    ports[name]=await reservePort();
    cleanup.push(()=>ports[name].release());
  }
  const bin=process.env.HELIXIS_PG16_BIN||"/usr/lib/postgresql/16/bin";
  assert.match(exec(bin+"/postgres",["--version"],{encoding:"utf8"}),/PostgreSQL\) 16\./,"PostgreSQL 16 runner required");
  const cert=dir+"/cert.pem",key=dir+"/key.pem",cluster=dir+"/pg";
  exec("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost,DNS:idp.test,IP:127.0.0.1"],{stdio:"ignore"});
  const pin=createHash("sha256").update(new (require("node:crypto").X509Certificate)(fs.readFileSync(cert)).publicKey.export({type:"spki",format:"der"})).digest("base64");
  exec(bin+"/initdb",["-D",cluster,"-U","postgres","--auth-local=trust","--auth-host=scram-sha-256"]);
  await ports.db.release();
  exec(bin+"/pg_ctl",["-D",cluster,"-l",dir+"/pg.log","-o","-h 127.0.0.1 -p "+ports.db.port+" -k "+dir+" -c ssl=on -c ssl_cert_file="+cert+" -c ssl_key_file="+key,"-w","start"]);
  cleanup.push(()=>exec(bin+"/pg_ctl",["-D",cluster,"-m","fast","stop"]));
  const database="helixis_synthetic_beta_ci";
  const maintenance=new Client({host:dir,port:ports.db.port,user:"postgres",database:"postgres"});
  await maintenance.connect();
  try{await maintenance.query("CREATE DATABASE "+database)}finally{await maintenance.end()}
  const client=new Client({host:dir,port:ports.db.port,user:"postgres",database});

  await client.connect();
  try {
    const stage=require("../scripts/staging-database.cjs");
    const {migrations}=require("../scripts/migrate.cjs").loadMigrationManifest();
    const password=randomBytes(24).toString("hex"),operatorPassword=randomBytes(24).toString("hex"),dbaPassword=randomBytes(24).toString("hex");
    await client.query("ALTER ROLE postgres PASSWORD '"+dbaPassword+"'");
    for(const [role,secret] of [[stage.WEB,password],[stage.OPERATOR,operatorPassword]])
      await client.query("CREATE ROLE "+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+secret+"'");
    const ca=fs.readFileSync(cert,"utf8");
    const url=(role,secret)=>"postgres://"+role+":"+secret+"@127.0.0.1:"+ports.db.port+"/"+database;
    const dbaUrl=url("postgres",dbaPassword),operatorUrl=url(stage.OPERATOR,operatorPassword);
    const dba=new Client(stage.connectionConfig(dbaUrl,ca,"postgres"));
    await dba.connect();
    const admissionId=randomUUID();
    let dbaWebPlan;
    try{
    const plan=await stage.dbaPlan(dba,migrations);
    const approval={HELIXIS_STAGING_ADMISSION_ID:admissionId,HELIXIS_STAGING_ADMISSION_EXPIRES_AT:new Date(Date.now()+86400000).toISOString(),
      HELIXIS_STAGING_CHANGE_REF:"isolated-ci",HELIXIS_STAGING_CONFIRM_TARGET:plan.confirmation,HELIXIS_STAGING_CONFIRM_APPLY:"YES"};
      const routeApproval={...approval,HELIXIS_STAGING_DBA_WEB_ROUTE_HOST:"127.0.0.1",
        HELIXIS_STAGING_DBA_WEB_ROUTE_PORT:String(ports.db.port),HELIXIS_STAGING_DBA_WEB_ROUTE_CA_FILE:cert};
      assert.equal(plan.applied,0);
      await assert.rejects(stage.planWebTarget(dba,migrations,routeApproval),/Completed migrations/);
      await assert.rejects(stage.prepare(dba,migrations,{...approval,HELIXIS_STAGING_CONFIRM_TARGET:"wrong"}),/confirmation/);
      assert.equal((await stage.dbaPlan(dba,migrations)).applied,0);
      assert.equal((await stage.prepare(dba,migrations,approval)).status,"PREPARED");
      assert.equal((await stage.dbaPlan(dba,migrations)).pending,0);
      await assert.rejects(stage.planWebTarget(dba,migrations,{...routeApproval,HELIXIS_STAGING_CONFIRM_TARGET:"wrong"}),/exact independently reviewed/);
      await assert.rejects(stage.planWebTarget(dba,migrations,{...routeApproval,HELIXIS_STAGING_ADMISSION_ID:randomUUID()}),/No matching active DBA-issued admission/);
      dbaWebPlan=await stage.planWebTarget(dba,migrations,routeApproval);
      assert.equal(dbaWebPlan.status,"WEB_TARGET_PLAN_ONLY");
      assert.equal(dbaWebPlan.privateConnectivity,"NOT_VERIFIED");
      assert.equal(dbaWebPlan.deploymentDecision,"NOT_AUTHORIZED");
      // Idempotency only for the exact recorded approval.
      assert.equal((await stage.prepare(dba,migrations,approval)).status,"PREPARED");
    }finally{await dba.end()}
    console.log("Dedicated staging migration chain, role profile and DBA admission verified");
    const operator=new Client(stage.connectionConfig(operatorUrl,ca,stage.OPERATOR));
    await operator.connect();cleanup.push(()=>operator.end());
    await assert.rejects(stage.dbaPlan(operator,migrations),/true DBA superuser/);
    const origin="https://127.0.0.1:"+ports.proxy.port, issuer="https://idp.test:"+ports.idp.port, redirect=origin+"/api/auth/oidc/callback";
    const scoped=redirect+"/stage-institution/demo";
    const authUrl=url(stage.WEB,password)+"?sslmode=verify-full&sslrootcert="+encodeURIComponent(cert);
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
    await ports.idp.release();
    await bind(idp,ports.idp.port);
    cleanup.push(()=>closeServer(idp));
    await ports.app.release();
    const runtimeEnv={
      PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",
      HOSTNAME:"127.0.0.1",PORT:String(ports.app.port),HELIXIS_APP_ORIGIN:origin,HELIXIS_DATABASE_URL:authUrl,
      HELIXIS_OIDC_MFA_AMR_VALUES:"otp",NODE_EXTRA_CA_CERTS:cert,HELIXIS_OIDC_ISSUER_URL:issuer,HELIXIS_OIDC_CLIENT_ID:"demo",HELIXIS_OIDC_CLIENT_AUTH_METHOD:"none",HELIXIS_OIDC_REDIRECT_URI:redirect,HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY:randomBytes(32).toString("hex"),HELIXIS_STAGING_DATABASE_CA_FILE:cert};
    const {checkWeb,planWeb}=require("../scripts/check-staging-web.cjs");
    const webPlan=await planWeb(runtimeEnv);
    assert.equal(webPlan.status,"PLAN_ONLY");
    assert.match(webPlan.targetSha256,/^[a-f0-9]{64}$/);
    assert.equal(webPlan.targetSha256,dbaWebPlan.targetSha256,"DBA-reported expected route must match the real TLS web connection");
    runtimeEnv.HELIXIS_STAGING_WEB_TARGET_SHA256=dbaWebPlan.targetSha256;
    await checkWeb(runtimeEnv);
    await assert.rejects(checkWeb({...runtimeEnv,HELIXIS_STAGING_WEB_TARGET_SHA256:"0".repeat(64)}),/target/);
    await assert.rejects(checkWeb({...runtimeEnv,HELIXIS_STAGING_WEB_TARGET_SHA256:undefined}),/target/);
    await assert.rejects(checkWeb({...runtimeEnv,HELIXIS_STAGING_DBA_DATABASE_URL:dbaUrl}),/Privileged/);
    await assert.rejects(checkWeb({...runtimeEnv,HELIXIS_DATABASE_URL:authUrl.replace("verify-full","require")}),/verified TLS/);
    await assert.rejects(checkWeb({...runtimeEnv,NODE_TLS_REJECT_UNAUTHORIZED:"0"}),/TLS bypass/);
    console.log("DBA-derived target matched TLS role-limited Render runtime preflight; missing/wrong target, privileged URL and weaker TLS denied");
    const app=spawn(process.execPath,[server],{stdio:"inherit",env:runtimeEnv});
    cleanup.push(()=>stopChild(app));
    await until(()=>fetch("http://127.0.0.1:"+ports.app.port+"/sign-in").then(r=>r.ok).catch(()=>false));
    const proxy=require("node:https").createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(req,res)=>{
      const upstream=require("node:http").request({hostname:"127.0.0.1",port:ports.app.port,path:req.url,method:req.method,
        headers:{...req.headers,"x-forwarded-proto":"https","x-forwarded-host":"127.0.0.1:"+ports.proxy.port,"x-forwarded-port":String(ports.proxy.port)}},response=>{
          res.writeHead(response.statusCode,response.headers);
          response.pipe(res);
        });
      upstream.on("error",()=>{res.writeHead(502);res.end()});
      req.pipe(upstream);
    });
    await ports.proxy.release();
    await bind(proxy,ports.proxy.port);
    cleanup.push(()=>closeServer(proxy));
    console.log("Standalone server ready behind loopback TLS proxy");
    function start(bin,args) {
    const child=spawn(bin,args,{stdio:"inherit",detached:true,env:{...process.env,NODE_ENV:"development",NEXT_TELEMETRY_DISABLED:"1"}});
    cleanup.push(()=>stopChild(child,true));
  }
  assert.equal(spawnSync("chromedriver",["--version"]).status,0,"ChromeDriver required");
  await ports.driver.release();
  start("chromedriver",["--port="+ports.driver.port,"--allowed-ips=127.0.0.1"]);
  const driver="http://127.0.0.1:"+ports.driver.port;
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
  // Use the actual keyboard navigation order and focus styling in Chrome.
  const pressKey=async value=>call("/actions",{actions:[{type:"key",id:"keyboard",
    actions:[{type:"keyDown",value},{type:"keyUp",value}]}]});
  await open(list);
  await pressKey("\uE004"); // Tab
  assert.equal(await run("document.activeElement.textContent.trim()"),"Skip to main content");
  assert.notEqual(await run("getComputedStyle(document.activeElement).outlineStyle"),"none");
  await pressKey("\uE007"); // Enter
  await until(()=>run("document.activeElement.id==='clinical-content'"));
  await pressKey("\uE004");
  assert.equal(await run("document.activeElement.getAttribute('aria-label')"),"Search assigned cases");
  assert.notEqual(await run("getComputedStyle(document.activeElement).outlineStyle"),"none");
  await pressKey("\uE004");
  assert.equal(await run("document.activeElement.getAttribute('aria-label')"),"Filter by progress");
  await fits();
  console.log("Keyboard skip link, visible focus and search/filter tab sequence verified");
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
  const db={transaction:async work=>{
    await operator.query("BEGIN");
    try{
      const result=await work(operator);
      await operator.query("COMMIT");return result;
    }catch(e){await operator.query("ROLLBACK");throw e}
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
  console.log("V1 and V2 grant revocation blocked the case and encounter. The V2 evidence remained read-only.");

  // All 30 independently specified fabricated cases must be visible only after
  // explicit publication and assignment, with every proof and assessment rendered.
  const {createSyntheticCaseCatalogue,syntheticCatalogueVersion}=require("../.test-dist/lib/domain/clinical/fixtures/synthetic-case-catalogue.js");
  const catalogue=createSyntheticCaseCatalogue();
  assert.equal(catalogue.length,30);
  const assigned=[],operations=[];
  for(const fixture of catalogue){
    const scope={...catalogueScope,subjectRef:fixture.id==="CAT-28"?v2Ref:"synthetic-"+randomUUID(),caseCode:syntheticCatalogueVersion+":"+fixture.id};
    const {confirmation,...item}=scope;
    if(fixture.id!=="CAT-28")operations.push({action:"PUBLISH",...item});
    operations.push({action:"ASSIGN",...item,membershipId:mid,expiresAt:new Date(Date.now()+3600000).toISOString()});
    assigned.push({fixture,scope,href:list+"&subjectRef="+scope.subjectRef});
  }
  // Exercise the actual persistent-staging operator entry point over verified
  // TLS using a DBA-issued expiring admission. No fixture resolver, URL override
  // or elevated role is used by this command.
  const manifestFile=path.join(dir,"operator-manifest.json");
  const writeOps=ops=>fs.writeFileSync(manifestFile,JSON.stringify({database,confirmation:"ISOLATED_SYNTHETIC_DATABASE",operations:ops}),{mode:0o600});
  writeOps(operations);
  const stageEnv={PATH:process.env.PATH,HOME:process.env.HOME,HELIXIS_STAGING_OPERATOR_DATABASE_URL:operatorUrl,
    HELIXIS_STAGING_DATABASE_CA_FILE:cert,HELIXIS_STAGING_ADMISSION_ID:admissionId};
  const cli=(command,extra={})=>spawnSync(process.execPath,["scripts/staging-catalogue.cjs",command,"--manifest",manifestFile],
    {env:{...stageEnv,...extra},encoding:"utf8",timeout:30000});
  const planned=cli("plan");
  assert.equal(planned.status,0,planned.stderr);
  const operatorPlan=JSON.parse(planned.stdout);
  assert.equal(operatorPlan.operationCount,59);
  const approveOps={HELIXIS_STAGING_OPERATOR_CONFIRM_TARGET:operatorPlan.target,
    HELIXIS_STAGING_OPERATOR_CONFIRM_MANIFEST_SHA256:operatorPlan.manifestSha256,HELIXIS_STAGING_OPERATOR_CONFIRM_APPLY:"YES"};
  assert.equal(cli("apply",{...approveOps,HELIXIS_STAGING_ADMISSION_ID:randomUUID()}).status,1);
  assert.equal(cli("apply",{...approveOps,HELIXIS_STAGING_OPERATOR_CONFIRM_MANIFEST_SHA256:"0".repeat(64)}).status,1);
  assert.equal(cli("apply",{...approveOps,HELIXIS_STAGING_OPERATOR_CONFIRM_TARGET:"wrong"}).status,1);
  assert.equal(cli("apply",{...approveOps,HELIXIS_STAGING_OPERATOR_CONFIRM_APPLY:"NO"}).status,1);
  // In this disposable cluster only, simulate expired/revoked admission and
  // restore the original test marker for the remaining browser journey.
  const marker=stage.CONTROL+".admission";
  const expiry=(await client.query("SELECT expires_at FROM "+marker)).rows[0].expires_at;
  await client.query("UPDATE "+marker+" SET expires_at=now()-interval '1 minute'");
  assert.equal(cli("plan").status,1);
  await client.query("UPDATE "+marker+" SET expires_at=$1,active=false",[expiry]);
  assert.equal(cli("apply",approveOps).status,1);
  await client.query("UPDATE "+marker+" SET active=true");
  assert.equal((await client.query("SELECT count(*) FROM helixis_synthetic_catalogue_publications")).rows[0].count,"1");
  // Extra role grants must fail closed, even if a DBA mistakenly added them.
  await client.query("GRANT UPDATE ON helixis_synthetic_catalogue_publications TO "+stage.OPERATOR);
  assert.equal(cli("apply",approveOps).status,1);
  await client.query("REVOKE UPDATE ON helixis_synthetic_catalogue_publications FROM "+stage.OPERATOR);
  const applied=cli("apply",approveOps);
  assert.equal(applied.status,0,applied.stderr);
  assert.equal(JSON.parse(applied.stdout).status,"COMMITTED");
  console.log("Staging operator manifest plan, wrong admission/target/digest/privilege denial and 59-operation atomic publication verified");
  await open(list);
  await see(/30 of 30 cases/);
  assert.equal(await run("document.querySelectorAll('section[aria-label=\"Case worklist\"] li').length"),30);
  assert.ok(!(await page()).includes("Metformin"));
  assert.ok(!(await page()).includes(otherRef));
  assert.ok(!(await page()).includes(subjectRef));
  const search=await call("/element",{using:"css selector",value:"input[type=search]"});
  await call("/element/"+search["element-6066-11e4-a52e-4f735466cecf"]+"/value",{text:"CAT-07"});
  await until(async()=>/1 of 30 cases/.test(await page()));
  await see(/CAT-07/);
  const checkedClaims={};
  for(const {fixture,href} of assigned){
    await open(href);
    await see(/Catalogue source evidence and stored claim proofs are immutable/i);
    const expectedStates=fixture.expectations.map(x=>x.assessment).sort();
    const expectedProofs=fixture.expectations.map(x=>x.proof).sort();
    const renderedStates=await run("Array.from(document.querySelectorAll('#evidence strong[data-state]'),n=>n.dataset.state).sort()");
    const renderedProofs=await run("Array.from(document.querySelectorAll('#proof article > h2'),n=>n.textContent.replace('Stored claim proof: ','')).sort()");
    assert.deepEqual(renderedStates,expectedStates,fixture.id+" reconciliation assessment");
    assert.deepEqual(renderedProofs,expectedProofs,fixture.id+" immutable stored proof");
    assert.equal(await run("document.querySelectorAll('#evidence tbody tr').length"),fixture.assertions.length,fixture.id+" source assertion retention");
    assert.equal(await run("document.querySelectorAll('[data-catalogue-review-form]').length"),fixture.expectations.length);
    const narrow=["CAT-01","CAT-07","CAT-12","CAT-16","CAT-20","CAT-23","CAT-29"].includes(fixture.id);
    if(narrow){await call("/window/rect",{width:390,height:844});await fits();}
    await follow(href.replace("?","/encounter?"));
    await see(/Encounter evidence brief/i);
    await see(/Source timeline/i);
    await see(/Coverage by source/i);
    const briefProofs=await run("Array.from(document.querySelectorAll('#proof h2'),n=>n.textContent.replace('Claim proof · ','')).sort()");
    assert.deepEqual(briefProofs,expectedProofs,fixture.id+" encounter proof");
    if(narrow){await fits();await call("/window/rect",{width:1320,height:900});}
    checkedClaims[fixture.scenario]=(checkedClaims[fixture.scenario]||0)+fixture.expectations.length;
  }
  await open(list);
  await see(/30 of 30 cases/);
  writeOps(assigned.map(({scope:{confirmation,...item}})=>({action:"REVOKE",...item,membershipId:mid})));
  const revokePlan=JSON.parse(cli("plan").stdout);
  assert.equal(cli("apply",{...approveOps,HELIXIS_STAGING_OPERATOR_CONFIRM_MANIFEST_SHA256:revokePlan.manifestSha256}).status,0);
  console.log("Staging operator revoked all 30 grants under a separate confirmed manifest");
  await open(list);await see(/No active synthetic case grants/i);
  await open(assigned[0].href);await see(/Clinical access not established/i);
  await logout();
  console.log("All 30 catalogue cases, every proof, responsive sample, encounter and grant revocations verified");

  // Reconstruct the entire disposable logical database on a NEW PostgreSQL 16
  // cluster, not merely another database with inherited globals. Never restore
  // role passwords; the isolated recovery DBA receives a new runner-only secret.
  // This does not exercise the future DBA's physical backup/PITR procedure.
  const backup=path.join(dir,"synthetic-backup.dump"),roles=path.join(dir,"synthetic-roles.sql");
  const connection=["-h",dir,"-p",String(ports.db.port),"-U","postgres","--no-password"];
  const countsSql="SELECT (SELECT count(*) FROM helixis_synthetic_catalogue_publications) AS publications,(SELECT count(*) FROM helixis_synthetic_catalogue_review_events) AS reviews,(SELECT count(*) FROM helixis_synthetic_catalogue_grant_events) AS grant_events";
  const originalCounts=(await client.query(countsSql)).rows[0];
  assert.equal(originalCounts.publications,"30");
  assert.equal(originalCounts.reviews,"2");
  assert.equal(originalCounts.grant_events,"62");
  // Compare complete fabricated records, including review and grant history,
  // not just row counts. Only digest comparisons leave the local query scope.
  const recordDigests=async db=>{
    const result=[];
    for(const table of ["helixis_synthetic_catalogue_publications","helixis_synthetic_catalogue_review_events",
      "helixis_synthetic_catalogue_grant_events","helixis_schema_migrations"]){
      const {rows}=await db.query("SELECT to_jsonb(t)::text AS record FROM "+table+" t ORDER BY 1");
      result.push(createHash("sha256").update(JSON.stringify(rows)).digest("hex"));
    }
    return result;
  };
  const roleSql="SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls,rolconfig FROM pg_roles WHERE left(rolname,8)='helixis_' ORDER BY rolname";
  const originalDigests=await recordDigests(client);
  const originalRoles=(await client.query(roleSql)).rows;
  assert.ok(originalRoles.length>2);
  const originalCluster=(await client.query("SELECT system_identifier::text AS id FROM pg_control_system()")).rows[0].id;
  exec(bin+"/pg_dumpall",[...connection,"--database=postgres","--roles-only","--no-role-passwords","--file="+roles]);
  exec(bin+"/pg_dump",[...connection,"--format=custom","--file="+backup,database]);
  fs.chmodSync(roles,0o600);fs.chmodSync(backup,0o600);
  const recoveryDir=path.join(dir,"recovery"),recoveryCluster=path.join(recoveryDir,"pg");
  fs.mkdirSync(recoveryDir,{mode:0o700});
  const recoveryPort=await reservePort();
  cleanup.push(()=>recoveryPort.release());
  // A distinct bootstrap name prevents a conflict when restoring the source
  // cluster's postgres role. The original source role OIDs are not assumed.
  const bootstrap="helixis_ci_recovery_bootstrap";
  exec(bin+"/initdb",["-D",recoveryCluster,"-U",bootstrap,"--auth-local=trust","--auth-host=scram-sha-256"]);
  await recoveryPort.release();
  exec(bin+"/pg_ctl",["-D",recoveryCluster,"-l",recoveryDir+"/pg.log","-o","-h 127.0.0.1 -p "+recoveryPort.port+" -k "+recoveryDir+" -c ssl=on -c ssl_cert_file="+cert+" -c ssl_key_file="+key,"-w","start"]);
  cleanup.push(()=>exec(bin+"/pg_ctl",["-D",recoveryCluster,"-m","fast","stop"]));
  const recoveryConnection=["-h",recoveryDir,"-p",String(recoveryPort.port),"-U",bootstrap,"--no-password"];
  exec(bin+"/psql",[...recoveryConnection,"-X","--set=ON_ERROR_STOP=1","--dbname=postgres","--file="+roles]);
  // --create preserves database ownership/ACL and restores the original name.
  exec(bin+"/pg_restore",[...recoveryConnection,"--exit-on-error","--create","--dbname=postgres",backup]);
  const restored=new Client({host:recoveryDir,port:recoveryPort.port,user:bootstrap,database});
  await restored.connect();
  try{
    assert.notEqual((await restored.query("SELECT system_identifier::text AS id FROM pg_control_system()")).rows[0].id,originalCluster);
    assert.deepEqual((await restored.query(countsSql)).rows[0],originalCounts);
    assert.deepEqual(await recordDigests(restored),originalDigests);
    assert.deepEqual((await restored.query(roleSql)).rows.filter(r=>r.rolname!==bootstrap),originalRoles);
    assert.equal((await restored.query("SELECT count(*) FROM pg_authid WHERE rolname NOT LIKE 'pg_%' AND rolpassword IS NOT NULL")).rows[0].count,"0");
    const protections=(await restored.query("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname IN ('helixis_synthetic_catalogue_publications','helixis_synthetic_catalogue_review_events','helixis_beta_mutation_limits','helixis_beta_onboarding_keys') ORDER BY relname")).rows;
    assert.equal(protections.length,4);
    assert.ok(protections.every(row=>row.relrowsecurity&&row.relforcerowsecurity));
    await restored.query("BEGIN");
    try{
      await restored.query("SET LOCAL ROLE helixis_beta_web");
      assert.equal((await restored.query("SELECT count(*) FROM helixis_synthetic_catalogue_publications")).rows[0].count,"0");
      await assert.rejects(restored.query("DELETE FROM helixis_synthetic_catalogue_publications"),error=>error.code==="42501");
    }finally{await restored.query("ROLLBACK")}
    // A recovery copy is not an admitted deployment. Use a fresh credential
    // solely for the read-only DBA verification over verified loopback TLS.
    const recoveryPassword=randomBytes(24).toString("hex");
    await restored.query("ALTER ROLE postgres PASSWORD '"+recoveryPassword+"'");
    const restoredDba=new Client(stage.connectionConfig("postgres://postgres:"+recoveryPassword+"@127.0.0.1:"+recoveryPort.port+"/"+database,ca,"postgres"));
    await restoredDba.connect();
    try{
      const recoveryPlan=await stage.dbaPlan(restoredDba,migrations);
      assert.equal(recoveryPlan.pending,0);
      assert.notEqual(recoveryPlan.clusterId,originalCluster);
      await require("../scripts/migrate.cjs").verifyDatabaseSchema(restoredDba,migrations);
      await stage.verifyProfile(restoredDba,stage.WEB,stage.WEB_GRANTS);
      await stage.verifyProfile(restoredDba,stage.OPERATOR,stage.OPERATOR_GRANTS);
      await stage.verifyAdmissionPrivileges(restoredDba);
      // Even if the new target is explicitly named, copied admission is not
      // valid for it; the normal DBA web target planning path must fail.
      await assert.rejects(stage.planWebTarget(restoredDba,migrations,{
        HELIXIS_STAGING_CONFIRM_TARGET:recoveryPlan.confirmation,
        HELIXIS_STAGING_ADMISSION_ID:admissionId,
        HELIXIS_STAGING_DBA_WEB_ROUTE_HOST:"127.0.0.1",
        HELIXIS_STAGING_DBA_WEB_ROUTE_PORT:String(recoveryPort.port),
        HELIXIS_STAGING_DBA_WEB_ROUTE_CA_FILE:cert,
      }),/No matching active DBA-issued admission/);
    }finally{await restoredDba.end()}
  }finally{await restored.end()}
  fs.unlinkSync(backup);fs.unlinkSync(roles);
  console.log("Cross-cluster synthetic logical recovery, restored schema/role profiles and stale admission rejection verified; backup and role archive deleted");
  evidence={schemaVersion:4,result:"PASSED",scope:"TEMPORARY_SYNTHETIC_CI_ONLY",catalogueCases:catalogue.length,
    claimChecks:Object.values(checkedClaims).reduce((a,b)=>a+b,0),scenarios:checkedClaims,
    tests:{identityAndOnboarding:true,reviewAndRevocation:true,allCatalogueCasesAndEncounterBriefs:true,
      responsiveLayoutSample:true,keyboardNavigationSample:true,dedicatedStagingDatabaseProfile:true,stagingOperatorManifest:true,restrictedWebRuntimePreflight:true,isolatedLogicalBackupRestore:true,restoredRlsAndLeastPrivilege:true,crossClusterRoleRestore:true,restoredMigrationIntegrity:true,copiedAdmissionRejected:true,rolePasswordsExcluded:true},
    humanUsabilityValidated:false,realClinicalDataUsed:false,externalBetaReleased:false};
  }finally{await client.end()}
});
