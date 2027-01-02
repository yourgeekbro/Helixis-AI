"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {assertRenderPrivate}=require("../scripts/render-private-profile.cjs");
const {review,requiredKeys,structuralFlags,externalFlags}=require("../scripts/validate-render-project.cjs");
const blank=require("../deploy/render-project-review.template.json");
const service="srv-1234567890abcdef";
const sha="a".repeat(40);
const env={RENDER:"true",RENDER_SERVICE_TYPE:"pserv",RENDER_GIT_REPO_SLUG:"yourgeekbro/Helixis-AI",
  RENDER_GIT_BRANCH:"main",IS_PULL_REQUEST:"false",RENDER_EXTERNAL_URL:"",RENDER_EXTERNAL_HOSTNAME:"",
  RENDER_SERVICE_ID:service,HELIXIS_RENDER_EXPECTED_SERVICE_ID:service,RENDER_GIT_COMMIT:sha};
test("Render binding admits only an exact approved private main service; local CI is unaffected",()=>{
  assert.doesNotThrow(()=>assertRenderPrivate({GITHUB_ACTIONS:"true"}));
  assert.doesNotThrow(()=>assertRenderPrivate(env));
  for(const patch of [{RENDER:"false"},{RENDER_SERVICE_TYPE:"web"},{RENDER_SERVICE_TYPE:"worker"},
    {RENDER_GIT_REPO_SLUG:"other/Helixis-AI"},{RENDER_GIT_BRANCH:"dev"},{IS_PULL_REQUEST:"true"},{IS_PULL_REQUEST:undefined},
    {RENDER_EXTERNAL_URL:"https://example.invalid"},{RENDER_EXTERNAL_HOSTNAME:"example.invalid"},
    {HELIXIS_RENDER_EXPECTED_SERVICE_ID:""},{RENDER_SERVICE_ID:"srv-wrong123456"},{RENDER_SERVICE_ID:undefined}])
    assert.throws(()=>assertRenderPrivate({...env,...patch}),/private main service/);
  assert.throws(()=>assertRenderPrivate({HELIXIS_RENDER_EXPECTED_SERVICE_ID:service}),/private main service/);
});
const now=Date.parse("2027-01-02T00:00:00.000Z");
const complete={...blank,observedAt:new Date(now).toISOString(),serviceId:service,approvedServiceId:service,
  configuredCommit:sha,approvedCommit:sha,environmentKeys:requiredKeys,
  ...Object.fromEntries([...structuralFlags,...externalFlags].map(k=>[k,true]))};
test("blank review is blocked; synthetic complete review matches but cannot authorize a deployment",()=>{
  assert.equal(review(blank,now).configurationStatus,"BLOCKED");
  assert.equal(review(blank,now).externalGateStatus,"BLOCKED");
  const pass=review(complete,now);
  assert.equal(pass.configurationStatus,"MANUAL_CONFIGURATION_MATCHED");
  assert.equal(pass.externalGateStatus,"REPORTED_COMPLETE");
  assert.equal(pass.deploymentDecision,"NOT_AUTHORIZED_BY_THIS_TOOL");
  assert.equal(JSON.stringify(pass).includes(service),false);
  assert.equal(JSON.stringify(pass).includes(sha),false);
});
test("every structural and external gate fails closed; stale or mismatched review rejected",()=>{
  for(const k of structuralFlags)for(const v of [null,false])assert.equal(review({...complete,[k]:v},now).configurationStatus,"BLOCKED",k);
  for(const k of externalFlags)for(const v of [null,false])assert.equal(review({...complete,[k]:v},now).externalGateStatus,"BLOCKED",k);
  for(const patch of [{serviceId:"srv-other12345"},{configuredCommit:"b".repeat(40)},
    {observedAt:new Date(now-86400001).toISOString()},{observedAt:new Date(now+1).toISOString()},
    {environmentKeys:requiredKeys.slice(1)},{environmentKeys:[...requiredKeys,"HELIXIS_STAGING_DBA_DATABASE_URL"]},
    {environmentKeys:[...requiredKeys,"RENDER_SERVICE_TYPE"]},{environmentKeys:[...requiredKeys,"PORT"]}])
    assert.equal(review({...complete,...patch},now).configurationStatus,"BLOCKED");
  for(const patch of [{secret:"don't print"},{environmentKeys:["DATABASE_URL=private"]},{environmentKeys:["KEY","KEY"]},
    {approvedCommit:"invalid"},{privateService:"true"},{observedAt:"2027-02-30T00:00:00.000Z"}])
    assert.throws(()=>review({...complete,...patch},now),/Invalid bounded/);
});
