#!/usr/bin/env node
"use strict";
// Read-only, explicit-target, credential-free probes for approved private
// synthetic staging. No browser/session data, network bypass or auto-release.
const fs=require("node:fs");
const {createHash}=require("node:crypto");
const originDigest=origin=>createHash("sha256").update(origin).digest("hex");
const release=require("./staging-release.cjs");
const assert=require("node:assert/strict");
const protectedPages=[
  ["dashboard","/dashboard"],["onboarding","/organization-onboarding"],["invitation","/accept-invitation"],
  ["clinical","/clinical/synthetic-probe?facilityId=fixture"],
  ["encounter","/clinical/synthetic-probe/encounter?facilityId=fixture&subjectRef=synthetic-probe"]
];
const apiRoute="/api/organizations/synthetic-probe/onboarding-status";
const insideChecks=["releaseMarker","portal","stylesheet","signIn",...protectedPages.map(x=>x[0]),"apiSessionDenied"];
const outsideChecks=["releaseMarker","portal","signIn",...protectedPages.map(x=>x[0]),"apiSessionDenied"];
const requireCheck=(v,m)=>{if(!v)throw Error(m)};
const redirects=[301,302,303,307,308];
function canonicalOrigin(raw) {
  const u=new URL(raw);
  requireCheck(u.protocol==="https:"&&u.origin===raw&&!u.username&&!u.password,"Exact HTTPS origin required.");
  return u.origin;
}
function options(env) {
  requireCheck(env.NODE_TLS_REJECT_UNAUTHORIZED!=="0","TLS verification may not be disabled.");
  const origin=canonicalOrigin(env.HELIXIS_PROBE_ORIGIN);
  requireCheck(env.HELIXIS_PROBE_CONFIRM_ORIGIN===origin&&env.HELIXIS_PROBE_CONFIRM==="YES","Exact target confirmation required.");
  const environmentRef=env.HELIXIS_PROBE_ENVIRONMENT_REF;
  requireCheck(/^[a-z][a-z0-9_-]{2,62}$/.test(environmentRef||""),"Non-sensitive staging environment alias required.");
  const expectedCommit=release.expectedRevision(env);
  const gateway=env.HELIXIS_PROBE_GATEWAY_LOGIN_ORIGIN?canonicalOrigin(env.HELIXIS_PROBE_GATEWAY_LOGIN_ORIGIN):undefined;
  requireCheck(gateway!==origin,"Gateway redirect origin, if supplied, must be distinct from the application.");
  return {origin,environmentRef,expectedCommit,gateway};
}
async function limitedText(response,limit=2*1024*1024) {
  if(!response.body)return "";
  const reader=response.body.getReader(),chunks=[];
  let length=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      requireCheck(length<=limit,"Response exceeded the bounded probe size.");
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString("utf8");
  }finally{await reader.cancel().catch(()=>{})}
}
async function get(origin,route,fetchFn=fetch){
  const u=new URL(route,origin);
  requireCheck(u.origin===origin,"Unapproved probe destination.");
  // Only fixed GET routes; never follow redirects, transmit cookies, request
  // login starts, use authorization headers, or store response bodies.
  return fetchFn(u.href,{method:"GET",redirect:"manual",cache:"no-store",
    credentials:"omit",signal:AbortSignal.timeout(8000),headers:{"Cache-Control":"no-cache"}});
}
async function discard(response){if(response.body)await response.body.cancel().catch(()=>{});}
function location(response,origin){
  const value=response.headers.get("location");
  return value?new URL(value,origin):null;
}
async function probe(mode,config,fetchFn=fetch){
  requireCheck(["inside","outside"].includes(mode),"Invalid vantage.");
  const {origin,expectedCommit,environmentRef,gateway}=config;
  const checks={};
  const request=route=>get(origin,route,fetchFn);
  const marker=release.markerPath(expectedCommit);
  if(mode==="inside"){
    const m=await request(marker);
    requireCheck(m.status===200&&m.headers.get("content-type")?.includes("application/json"),"Release marker unavailable.");
    release.validateMarker(JSON.parse(await limitedText(m,1024)),expectedCommit,release.manifestDigest());
    checks.releaseMarker=true;
    const home=await request("/");
    requireCheck(home.status===200&&home.headers.get("content-type")?.includes("text/html"),"Portal not served.");
    const html=await limitedText(home);
    requireCheck(/helixis/i.test(html),"Unexpected portal.");
    checks.portal=true;
    const css=html.match(/href="(\/_next\/static\/[^"<>]+\.css)"/)?.[1];
    requireCheck(css&&new URL(css,origin).pathname.startsWith("/_next/static/"),"Expected packaged stylesheet.");
    const asset=await request(css);
    try{requireCheck(asset.status===200&&asset.headers.get("content-type")?.includes("text/css"),"Stylesheet not served.");checks.stylesheet=true;}
    finally{await discard(asset);}
    const signin=await request("/sign-in");
    requireCheck(signin.status===200&&signin.headers.get("content-type")?.includes("text/html"),"Sign-in unavailable.");
    requireCheck(/href="\/api\/auth\/oidc\/start"/.test(await limitedText(signin)),"Configured invitation-only OIDC sign-in absent.");
    checks.signIn=true;
    for(const [id,route] of protectedPages){
      const r=await request(route);
      try{
        const to=location(r,origin);
        requireCheck(redirects.includes(r.status)&&to?.origin===origin&&to.pathname==="/sign-in","Protected route did not redirect to local sign-in: "+id);
        checks[id]=true;
      }finally{await discard(r);}
    }
    const api=await request(apiRoute);
    requireCheck(api.status===401&&api.headers.get("cache-control")?.includes("no-store")&&
      api.headers.get("referrer-policy")==="no-referrer","API did not return fail-closed session denial.");
    assert.deepEqual(JSON.parse(await limitedText(api,4096)),{error:"SESSION_REQUIRED"});
    checks.apiSessionDenied=true;
  }else{
    for(const [id,route] of [["releaseMarker",marker],["portal","/"],["signIn","/sign-in"],...protectedPages,["apiSessionDenied",apiRoute]]){
      const r=await request(route);
      try{
        const to=location(r,origin);
        // Network errors are inconclusive, never a pass. A configured access-
        // gateway redirect must point to that exact HTTPS origin, not app sign-in.
        const denied=[401,403].includes(r.status)||(redirects.includes(r.status)&&gateway&&to?.origin===gateway&&!to.username&&!to.password);
        requireCheck(denied,"Outside-boundary request was not explicitly denied by the approved gateway: "+id);
        // An app 401/403 is not evidence of a gateway denial; for the public
        // portal and static marker the inside probe separately expects 200.
        const body=await limitedText(r,65536);
        requireCheck(!body.includes('"SYNTHETIC_CLOSED_BETA_BUILD"')&&!/href="\/api\/auth\/oidc\/start"/.test(body)&&
          !/"error"\s*:\s*"(?:SESSION_REQUIRED|ORGANIZATION_ACCESS_DENIED|AUTH_CONFIGURATION_UNAVAILABLE)"/.test(body),"App response leaked outside boundary.");
        checks[id]=true;
      }finally{await discard(r);}
    }
  }
  return {schemaVersion:1,scope:"HOSTED_SYNTHETIC_HTTP_PROBE_ONLY",result:"PASSED",mode,
    environmentRef,expectedCommit,originSha256:originDigest(origin),releaseMarkerVerified:mode==="inside",observedAt:new Date().toISOString(),checks,
    authenticatedJourneyValidated:false,humanUsabilityValidated:false,externalBetaReleased:false};
}
function validateEvidence(report,mode,config){
  requireCheck(report&&Object.keys(report).sort().join()==="authenticatedJourneyValidated,checks,environmentRef,expectedCommit,externalBetaReleased,humanUsabilityValidated,mode,observedAt,originSha256,releaseMarkerVerified,result,schemaVersion,scope","Unexpected probe evidence fields.");
  requireCheck(report.schemaVersion===1&&report.scope==="HOSTED_SYNTHETIC_HTTP_PROBE_ONLY"&&report.result==="PASSED"&&
    report.mode===mode&&report.environmentRef===config.environmentRef&&report.expectedCommit===config.expectedCommit&&report.originSha256===originDigest(config.origin)&&
    report.releaseMarkerVerified===(mode==="inside")&&report.authenticatedJourneyValidated===false&&
    report.humanUsabilityValidated===false&&report.externalBetaReleased===false,"Probe evidence does not match the reviewed candidate.");
  const timestamp=Date.parse(report.observedAt);
  requireCheck(Number.isFinite(timestamp)&&new Date(timestamp).toISOString()===report.observedAt&&timestamp<=Date.now()+60000&&timestamp>=Date.now()-86400000,"Probe evidence is stale or invalid.");
  const expected=Object.fromEntries((mode==="inside"?insideChecks:outsideChecks).map(k=>[k,true]));
  assert.deepEqual(report.checks,expected);
}
function verifyPair(inside,outside,config){
  validateEvidence(inside,"inside",config);
  validateEvidence(outside,"outside",config);
  return {status:"HTTP_PROBE_PAIR_VALIDATED",environmentRef:config.environmentRef,expectedCommit:config.expectedCommit,
    insideObservedAt:inside.observedAt,outsideObservedAt:outside.observedAt,releaseDecision:"NOT_ESTABLISHED"};
}
function readReport(p){
  const s=fs.statSync(p);
  requireCheck(s.isFile()&&s.size<=8192,"Invalid probe evidence file.");
  return JSON.parse(fs.readFileSync(p,"utf8"));
}
async function main(args,env){
  requireCheck(env.GITHUB_ACTIONS!=="true","Hosted probes must run from independently approved host/network vantage points, never ordinary CI.");
  const config=options(env);
  release.checkedRevision(env);
  if(args[0]==="verify-pair"){
    requireCheck(args.length===3,"Usage: staging:probe -- verify-pair <inside.json> <outside.json>");
    console.log(JSON.stringify(verifyPair(readReport(args[1]),readReport(args[2]),config),null,2));
    return;
  }
  requireCheck(args.length===3&&["inside","outside"].includes(args[0])&&args[1]==="--output","Usage: staging:probe -- inside|outside --output <private.json>");
  // An existing result cannot be silently replaced. Only a completed probe
  // may write the bounded, aggregate result, without URLs or response data.
  requireCheck(!fs.existsSync(args[2]),"Select a new private output file.");
  const report=await probe(args[0],config);
  validateEvidence(report,args[0],config);
  fs.writeFileSync(args[2],JSON.stringify(report,null,2)+"\n",{mode:0o600,flag:"wx"});
  console.log(JSON.stringify(report,null,2));
}
module.exports={canonicalOrigin,options,probe,validateEvidence,verifyPair,insideChecks,outsideChecks};
if(require.main===module)main(process.argv.slice(2),process.env).catch(()=>{
  console.error("Hosted staging HTTP probe failed or inconclusive. No successful evidence was reported. Check approved origin, boundary, TLS, deployed revision and route protection.");
  process.exitCode=1;
});
