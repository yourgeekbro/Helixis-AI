const test=require("node:test");
const assert=require("node:assert/strict");
const release=require("../scripts/staging-release.cjs");
const hosted=require("../scripts/probe-hosted-staging.cjs");
const sha="a".repeat(40),origin="https://beta.example.test",gateway="https://access.example.test";
const config={origin,expectedCommit:sha,environmentRef:"synthetic-beta-test",gateway};
const marker={schemaVersion:1,scope:"SYNTHETIC_CLOSED_BETA_BUILD",commit:sha,manifestSha256:release.manifestDigest(),nodeMajor:24};
function response(body,status=200,headers={}){return new Response(body,{status,headers});}
function app(url,request){
  const u=new URL(url);
  assert.equal(u.origin,origin);assert.equal(request.method,"GET");assert.equal(request.redirect,"manual");
  assert.equal(request.credentials,"omit");assert.equal(request.headers.Authorization,undefined);
  assert.equal(request.headers.Cookie,undefined);
  if(u.pathname===release.markerPath(sha))return response(JSON.stringify(marker),200,{"content-type":"application/json"});
  if(u.pathname==="/")return response('<html>helixis<link href="/_next/static/css/a.css"></html>',200,{"content-type":"text/html"});
  if(u.pathname==="/_next/static/css/a.css")return response("body{}",200,{"content-type":"text/css"});
  if(u.pathname==="/sign-in")return response('<a href="/api/auth/oidc/start">Sign in</a>',200,{"content-type":"text/html"});
  if(u.pathname.startsWith("/api/"))return response(JSON.stringify({error:"SESSION_REQUIRED"}),401,{"Cache-Control":"no-store","Referrer-Policy":"no-referrer","content-type":"application/json"});
  return response(null,307,{location:"/sign-in"});
}
test("packaged release marker must bind exact expected commit and schema digest",()=>{
  assert.deepEqual(release.validateMarker(marker,sha,release.manifestDigest()),marker);
  for(const bad of [{...marker,commit:"b".repeat(40)},{...marker,manifestSha256:"0".repeat(64)},{...marker,nodeMajor:20},{...marker,url:origin}])
    assert.throws(()=>release.validateMarker(bad,sha,release.manifestDigest()));
  assert.throws(()=>release.expectedRevision({RENDER:"true",RENDER_GIT_COMMIT:"b".repeat(40),HELIXIS_RELEASE_EXPECTED_COMMIT:sha}));
  assert.equal(release.expectedRevision({RENDER:"true",RENDER_GIT_COMMIT:sha,HELIXIS_RELEASE_EXPECTED_COMMIT:sha}),sha);
});
test("hosted probe requires canonical approved HTTPS target and TLS",()=>{
  const env={HELIXIS_RELEASE_EXPECTED_COMMIT:sha,HELIXIS_PROBE_ORIGIN:origin,HELIXIS_PROBE_CONFIRM_ORIGIN:origin,
    HELIXIS_PROBE_CONFIRM:"YES",HELIXIS_PROBE_ENVIRONMENT_REF:config.environmentRef};
  assert.equal(hosted.options(env).origin,origin);
  for(const invalid of [{HELIXIS_PROBE_ORIGIN:"http://beta.example.test"},{HELIXIS_PROBE_ORIGIN:origin+"/dashboard"},
    {HELIXIS_PROBE_ORIGIN:"https://user:pass@beta.example.test"},{HELIXIS_PROBE_CONFIRM_ORIGIN:"https://other.example.test"},
    {HELIXIS_PROBE_CONFIRM:"NO"},{NODE_TLS_REJECT_UNAUTHORIZED:"0"},{HELIXIS_PROBE_GATEWAY_LOGIN_ORIGIN:origin}])
    assert.throws(()=>hosted.options({...env,...invalid}));
});
test("inside sample verifies actual marker, portal/static asset, configured sign-in and protected routes",async()=>{
  const inside=await hosted.probe("inside",config,app);
  hosted.validateEvidence(inside,"inside",config);
  assert.equal(inside.authenticatedJourneyValidated,false);
  assert.equal(inside.humanUsabilityValidated,false);
  assert.throws(()=>hosted.validateEvidence({...inside,externalBetaReleased:true},"inside",config));
  for(const [route,r] of [
    [release.markerPath(sha),()=>response(JSON.stringify({...marker,commit:"b".repeat(40)}),200,{"content-type":"application/json"})],
    ["/sign-in",()=>response("Unavailable",200,{"content-type":"text/html"})],
    ["/dashboard",()=>response(null,307,{location:gateway+"/login"})],
    ["/api/organizations/synthetic-probe/onboarding-status",()=>response("{}",401)],
  ])await assert.rejects(hosted.probe("inside",config,(url,req)=>new URL(url).pathname===route?r():app(url,req)));
});
test("outside requires explicit gateway denial and distinct fresh reports for exact origin and candidate",async()=>{
  const inside=await hosted.probe("inside",config,app);
  const outside=await hosted.probe("outside",config,()=>response(null,302,{location:gateway+"/login"}));
  const denied=await hosted.probe("outside",config,()=>response("Access denied",403));
  assert.equal(hosted.verifyPair(inside,denied,config).releaseDecision,"NOT_ESTABLISHED");
  assert.equal(hosted.verifyPair(inside,outside,config).status,"HTTP_PROBE_PAIR_VALIDATED");
  await assert.rejects(hosted.probe("outside",config,app));
  await assert.rejects(hosted.probe("outside",config,()=>response(null,302,{location:origin+"/sign-in"})));
  await assert.rejects(hosted.probe("outside",config,()=>response(null,302,{location:"https://unapproved.example.test/login"})));
  await assert.rejects(hosted.probe("outside",config,()=>{throw Error("network unreachable")}));
  await assert.rejects(hosted.probe("outside",config,(url,req)=>new URL(url).pathname.startsWith("/api/")?app(url,req):response("Denied",403)));
  for(const bad of [{...outside,originSha256:"b".repeat(64)},{...outside,expectedCommit:"b".repeat(40)},
    {...outside,observedAt:new Date(Date.now()-2*86400000).toISOString()},{...outside,checks:{...outside.checks,portal:false}},
    {...outside,humanUsabilityValidated:true}])assert.throws(()=>hosted.verifyPair(inside,bad,config));
});
