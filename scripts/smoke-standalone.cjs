// Verify the actual shipping build on loopback with no database or IdP
// configuration. This is a packaging/fail-closed smoke test, not deployment.
const {once} = require("node:events");
const {spawn} = require("node:child_process");
const net = require("node:net");
const assert = require("node:assert/strict");
const {setTimeout:delay} = require("node:timers/promises");
const {prepareStandalone} = require("./prepare-standalone.cjs");

async function smoke() {
  const server = prepareStandalone();
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
  const origin = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [server], {
    env:{PATH:process.env.PATH, HOME:process.env.HOME, NODE_ENV:"production",
      NEXT_TELEMETRY_DISABLED:"1", HOSTNAME:"127.0.0.1", PORT:String(port)}, stdio:"inherit"
  });
  const closed = once(child,"close");
  const get = route => fetch(origin+route,{redirect:"manual",signal:AbortSignal.timeout(5000)});
  try {
    let home;
    for (let i=0;i<60;i++) {
      if (child.exitCode!==null) throw Error("Standalone server stopped");
      home = await get("/").catch(()=>null);
      if (home?.ok) break;
      await delay(200);
    }
    assert.ok(home?.ok,"Standalone home must load");
    const html = await home.text();
    if(process.env.GITHUB_ACTIONS==="true"||process.env.HELIXIS_RELEASE_EXPECTED_COMMIT){
      const release=require("./staging-release.cjs"),sha=release.expectedRevision(process.env);
      const response=await get(release.markerPath(sha));
      assert.equal(response.status,200,"Packaged release marker must be served by the actual build");
      release.validateMarker(await response.json(),sha,release.manifestDigest());
      console.log("Exact candidate release marker verified on actual standalone server.");
    }
    assert.match(html,/Helixis|helixis/);
    // Regression checks for the public landing journey and its synthetic-only boundary.
    assert.match(html,/HELIXIS CLINICAL INTELLIGENCE WORKSPACE/);
    assert.match(html,/Every claim/);
    assert.match(html,/Invitation-only synthetic beta/);
    assert.match(html,/Public registration and live clinical data access are not enabled/);
    assert.match(html,/Synthetic evaluation only/);
    assert.match(html,/SIMULATED DATA FLOW/);
    assert.match(html,/FABRICATED EVIDENCE EVENT/);
    assert.match(html,/SECOND SOURCE PENDING/);
    assert.match(html,/Workflow stations/);
    assert.match(html,/No patient data or clinical decisions/);
    for (const id of ["world", "workflow-explained", "product", "roadmap", "trust", "faq", "evidence-example"]) {
      assert.ok(html.includes('href="#' + id + '"'), "Landing anchor missing: " + id);
      assert.ok(html.includes('id="' + id + '"'), "Landing section missing: " + id);
    }
    for (const [route, expected] of [
      ["/demo", /All patient records and activity shown are synthetic sample data/],
      ["/demo/workspace/reconciliation", /Nothing is written back to the chart/],
      ["/sign-up", /Public registration is closed/],
      ["/sign-in", /Welcome back/],
    ]) {
      assert.ok(html.includes('href="' + route + '"'), "Landing link missing: " + route);
      const destination = await get(route);
      assert.equal(destination.status, 200, "Landing destination must load: " + route);
      assert.match(await destination.text(), expected, "Landing destination copy: " + route);
    }
    const css = html.match(/href="(\/_next\/static\/[^"<>]+\.css)"/)?.[1];
    assert.ok(css,"Expected packaged static stylesheet");
    assert.equal((await get(css)).status,200);
    for (const route of ["/dashboard","/organization-onboarding","/accept-invitation","/clinical/synthetic-smoke?facilityId=fixture"]) {
      const denied=await get(route);
      const location=denied.headers.get("location");
      assert.ok(location && new URL(location,origin).pathname==="/sign-in",
        "Unauthenticated route must redirect: "+route);
    }
    const signin=await get("/sign-in");
    assert.equal(signin.status,200);
    assert.doesNotMatch(await signin.text(),/href="\/api\/auth\/oidc\/start"/);
    console.log("Actual production package served the application and CSS; protected routes failed closed.");
  } finally {
    child.kill("SIGTERM");
    // Force termination if graceful shutdown hangs. No service remains listening.
    const timer=setTimeout(()=>child.kill("SIGKILL"),5000);
    try {await closed;} finally {clearTimeout(timer);}
  }
}

// Exercise the hosted-probe implementation against the actual reviewed package
// using a disposable loopback TLS gateway. No real external IdP, database,
// clinician login or deployment is involved, and no hosted evidence is written.
async function probeSmoke(){
  if(process.env.GITHUB_ACTIONS!=="true"&&!process.env.HELIXIS_RELEASE_EXPECTED_COMMIT)return;
  const release=require("./staging-release.cjs"),hosted=require("./probe-hosted-staging.cjs");
  const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
  const https=require("node:https"),http=require("node:http");
  const {execFileSync}=require("node:child_process");
  const {randomBytes}=require("node:crypto");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"helixis-probe-"));
  const cert=path.join(dir,"cert.pem"),key=path.join(dir,"key.pem");
  let proxy,child,closed,inside=true;
  try{
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1"],{stdio:"ignore"});
    const ca=fs.readFileSync(cert);
    const socket=net.createServer();
    socket.listen(0,"127.0.0.1");await once(socket,"listening");
    const port=socket.address().port;
    await new Promise((resolve,reject)=>socket.close(err=>err?reject(err):resolve()));
    proxy=https.createServer({cert:ca,key:fs.readFileSync(key)},(req,res)=>{
      if(!inside){res.writeHead(403,{"Content-Type":"text/plain"});res.end("Test gateway denied");return;}
      const upstream=http.request({hostname:"127.0.0.1",port,path:req.url,method:req.method,
        headers:{...req.headers,"x-forwarded-proto":"https","x-forwarded-host":req.headers.host,"x-forwarded-port":String(proxy.address().port)}},response=>{
        res.writeHead(response.statusCode,response.headers);response.pipe(res);
      });
      upstream.on("error",()=>{res.writeHead(502);res.end();});req.pipe(upstream);
    });
    proxy.listen(0,"127.0.0.1");await once(proxy,"listening");
    const origin="https://127.0.0.1:"+proxy.address().port,server=prepareStandalone();
    child=spawn(process.execPath,[server],{env:{PATH:process.env.PATH,HOME:process.env.HOME,
      NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",HOSTNAME:"127.0.0.1",PORT:String(port),
      HELIXIS_APP_ORIGIN:origin,HELIXIS_DATABASE_URL:"postgres://synthetic:unused@127.0.0.1:1/helixis_synthetic_beta_probe?sslmode=verify-full",
      HELIXIS_OIDC_ISSUER_URL:"https://unused.synthetic.test",HELIXIS_OIDC_CLIENT_ID:"synthetic-probe",
      HELIXIS_OIDC_CLIENT_AUTH_METHOD:"none",HELIXIS_OIDC_REDIRECT_URI:origin+"/api/auth/oidc/callback",
      HELIXIS_OIDC_MFA_AMR_VALUES:"otp",HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY:randomBytes(32).toString("hex")},stdio:"inherit"});
    closed=once(child,"close");
    const backend="http://127.0.0.1:"+port;
    let ready=false;
    for(let i=0;i<60;i++){
      if(child.exitCode!==null)throw Error("Configured standalone server stopped.");
      const response=await fetch(backend+"/",{signal:AbortSignal.timeout(3000)}).catch(()=>null);
      if(response?.ok){await response.body.cancel();ready=true;break;}
      await delay(200);
    }
    assert.ok(ready,"Configured production package started.");
    // Minimal test transport with verified per-test CA; no TLS bypass.
    const tlsFetch=(url,options)=>new Promise((resolve,reject)=>{
      const req=https.get(url,{ca,method:options.method,headers:options.headers,signal:options.signal,rejectUnauthorized:true},res=>{
        const buffers=[];let length=0;
        res.on("data",chunk=>{length+=chunk.length;if(length>2*1024*1024)res.destroy(Error("Too large"));else buffers.push(chunk);});
        res.on("error",reject);
        res.on("end",()=>resolve(new Response(Buffer.concat(buffers),{status:res.statusCode,headers:res.headers})));
      });
      req.on("error",reject);
    });
    const config={origin,expectedCommit:release.expectedRevision(process.env),environmentRef:"loopback-ci-only"};
    const observedInside=await hosted.probe("inside",config,tlsFetch);
    // Deliberately simulated gateway refusal at the *same* loopback origin.
    inside=false;
    const observedOutside=await hosted.probe("outside",config,tlsFetch);
    assert.equal(hosted.verifyPair(observedInside,observedOutside,config).releaseDecision,"NOT_ESTABLISHED");
    console.log("Actual standalone release identity, configured sign-in, protected HTTP routes, and simulated TLS gateway denial probes verified on loopback.");
  }finally{
    if(child){child.kill("SIGTERM");const timer=setTimeout(()=>child.kill("SIGKILL"),5000);try{await closed;}finally{clearTimeout(timer);}}
    if(proxy)await new Promise((resolve,reject)=>{proxy.close(error=>error?reject(error):resolve());proxy.closeAllConnections();});
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
smoke().then(probeSmoke).catch(error=>{console.error(error);process.exitCode=1});
