"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {TASKS,template,summarize,privatePath,readPrivate}=require("../scripts/validate-beta-usability.cjs");
const config={commit:"a".repeat(40),environmentRef:"fake-beta",deploymentRef:"fake-deploy"};
const now=Date.parse("2027-01-02T12:00:00.000Z"),ratified="2027-01-02T08:00:00.000Z",observed="2027-01-02T10:00:00.000Z";
function complete(){
  const r=template(config,3);
  r.protocolApprovalRef="REF-TEST01";r.protocolRatifiedAt=ratified;
  r.sessions.forEach((s,i)=>{
    Object.assign(s,{observerCode:"O01",observedCommit:config.commit,observedDeploymentRef:config.deploymentRef,observedAt:observed,
      keyboardOnly:i===0,narrowViewport:i===1});
    s.observations.forEach(o=>Object.assign(o,{outcome:"UNASSISTED",acceptanceCheck:"MET",elapsedSeconds:60+i*10}));
  });
  return r;
}
const issue=(severity="HIGH")=>({issueRef:"I001",severity,reportedAt:observed,reportedCommit:config.commit,evidenceRef:"REF-ISS1",
  disposition:"OPEN",retest:null});
const summarizeRecord=r=>summarize(r,config,now);
test("blank prompt does not claim observed usability, accepts only proposed 3–5 cohort",()=>{
  for(const n of [3,4,5]){
    const r=template(config,n),s=summarizeRecord(r);
    assert.equal(r.sessions.length,n);
    assert.equal(s.completedSessions,0);
    assert.equal(s.tasks.planned,n*10);
    assert.equal(s.tasks.attempted,0);
    assert.equal(s.tasks.notAttempted,n*10);
    assert.equal(s.tasks.unassistedRatePercent,null);
    assert.equal(s.status,"INCOMPLETE_OR_BLOCKED");
    assert.ok(s.blockers.includes("PROTOCOL_RATIFICATION_PENDING"));
    assert.equal(s.releaseDecision,"NOT_AUTHORIZED");
  }
  for(const n of [0,2,6,"3"])assert.throws(()=>template(config,n));
});
test("complete synthetic observation fixture produces only review-required aggregate, preserves assistance and median",()=>{
  const r=complete();
  r.sessions[1].observations[0].outcome="HELPED";
  r.sessions[2].observations[0].elapsedSeconds=null;
  const s=summarizeRecord(r);
  assert.equal(s.status,"OBSERVATIONS_COMPLETE_REVIEW_REQUIRED");
  assert.equal(s.completedSessions,3);
  assert.equal(s.tasks.attempted,30);
  assert.equal(s.tasks.unassisted,29);
  assert.equal(s.tasks.helped,1);
  assert.equal(s.tasks.unassistedRatePercent,96.7);
  assert.equal(s.perTask.T01.timed,2);
  assert.equal(s.perTask.T01.medianSeconds,65);
  assert.equal(s.perTask.T02.medianSeconds,70);
  assert.deepEqual(s.blockers,[]);
  assert.equal(s.humanUsabilityApproval,"NOT_ESTABLISHED");
  assert.equal(s.clinicalEffectivenessValidated,false);
  assert.equal(s.releaseDecision,"NOT_AUTHORIZED");
  const serialized=JSON.stringify(s);
  for(const privateField of ["evaluatorCode","observerCode","REF-TEST01","E01","O01"])assert.ok(!serialized.includes(privateField));
});
test("observation gaps, unsuccessful acceptance, missing accessibility and open serious issues block",()=>{
  const r=complete();
  const obs=r.sessions[0].observations[0];
  r.issues.push(issue("CRITICAL"));
  Object.assign(obs,{outcome:"FAILED",acceptanceCheck:"NOT_MET",issueRefs:["I001"]});
  r.sessions.forEach(s=>s.narrowViewport=false);
  let s=summarizeRecord(r);
  assert.ok(s.blockers.includes("OPEN_CRITICAL_OR_HIGH_ISSUE"));
  assert.ok(s.blockers.includes("INCOMPLETE_OR_UNSUCCESSFUL_TASKS"));
  assert.ok(s.blockers.includes("KEYBOARD_ONLY_SAMPLE_MISSING"));
  assert.ok(s.blockers.includes("NARROW_VIEWPORT_SAMPLE_MISSING"));
  assert.equal(s.issues.CRITICAL.open,1);
  assert.equal(s.tasks.failed,1);
  assert.equal(s.tasks.acceptanceNotMetOrUnobserved,1);
  const b=complete();
  b.sessions[0].observations[0].acceptanceCheck="NOT_OBSERVED";
  s=summarizeRecord(b);assert.ok(s.blockers.includes("INCOMPLETE_OR_UNSUCCESSFUL_TASKS"));
  const h=complete();h.issues.push(issue("HIGH"));
  assert.ok(summarizeRecord(h).blockers.includes("OPEN_CRITICAL_OR_HIGH_ISSUE"));
  const m=complete();m.issues.push(issue("MEDIUM"));
  assert.equal(summarizeRecord(m).issues.MEDIUM.open,1);
  assert.equal(summarizeRecord(m).status,"OBSERVATIONS_COMPLETE_REVIEW_REQUIRED");
});
test("remediation requires linked exact-deployment retest; missing issue references and failed final observations cannot be waived",()=>{
  const r=complete();const i=issue("HIGH");r.issues.push(i);
  i.disposition="REMEDIATED_AND_RETESTED";
  assert.throws(()=>summarizeRecord(r));
  i.retest={candidateCommit:"b".repeat(40),deploymentRef:config.deploymentRef,observedAt:observed,
    reviewerCode:"R01",evidenceRef:"REF-TEST02",result:"MET"};
  assert.throws(()=>summarizeRecord(r));
  i.retest.candidateCommit=config.commit;i.retest.deploymentRef="old-deploy";
  assert.throws(()=>summarizeRecord(r));
  i.retest.deploymentRef=config.deploymentRef;i.retest.observedAt=ratified;
  assert.throws(()=>summarizeRecord(r));
  i.retest.observedAt=observed;assert.equal(summarizeRecord(r).status,"OBSERVATIONS_COMPLETE_REVIEW_REQUIRED");
  r.sessions[0].observations[0].issueRefs=["I999"];assert.throws(()=>summarizeRecord(r));
  Object.assign(r.sessions[0].observations[0],{outcome:"FAILED",acceptanceCheck:"NOT_MET",issueRefs:["I001"]});
  assert.equal(summarizeRecord(r).status,"INCOMPLETE_OR_BLOCKED");
});
test("reject mismatched commit/deployment/environment, forged observation fields, duplicate or missing rows and invalid timestamps",()=>{
  const mutations=[
    r=>r.candidateCommit="b".repeat(40), r=>r.deploymentRef="old-deploy",r=>r.environmentRef="other-beta",
    r=>r.sessions[0].observedCommit="b".repeat(40),r=>r.sessions[0].observedDeploymentRef="old-deploy",
    r=>r.sessions[0].observedAt="2027-01-01T00:00:00.000Z",r=>r.sessions[0].observedAt="2027-01-03T00:00:00.000Z",
    r=>r.sessions[0].observerCode=null,r=>r.sessions[0].observationNotes="unexpected",
    r=>r.protocolApprovalRef=null,r=>r.protocolRatifiedAt=null,r=>r.sessions.pop(),
    r=>r.sessions[1].evaluatorCode=r.sessions[0].evaluatorCode,
    r=>r.sessions[0].observations.pop(),r=>r.sessions[0].observations[0].taskId=TASKS[1],
    r=>r.sessions[0].observations[0].elapsedSeconds=-1,r=>r.sessions[0].observations[0].outcome="NOT_ATTEMPTED",
    r=>r.sessions[0].observations[0].acceptanceCheck="NOT_MET",
    r=>r.issues.push({...issue(),evidenceRef:"https://example.invalid"}),r=>r.issues.push(issue(),issue()),
    r=>r.humanUsabilityApproval=true
  ];
  for(const mutation of mutations){const r=complete();mutation(r);assert.throws(()=>summarizeRecord(r));}
});
test("private files cannot be stored within checkout or read from symlinks, public files or oversized input",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"helixis-usability-test-"));
  try{
    const checkout=path.join(dir,"checkout");fs.mkdirSync(checkout);
    const file=path.join(dir,"private.json");
    fs.writeFileSync(file,JSON.stringify(template(config,3)),{mode:0o600});
    assert.equal(privatePath(file,checkout),file);
    assert.throws(()=>privatePath(path.join(checkout,"forbidden.json"),checkout));
    assert.throws(()=>privatePath("relative.json",checkout));
    const read=readPrivate(file);
    assert.equal(read.record.plannedEvaluators,3);assert.match(read.sha256,/^[0-9a-f]{64}$/);
    fs.chmodSync(file,0o644);assert.throws(()=>readPrivate(file));fs.chmodSync(file,0o600);
    const link=path.join(dir,"link.json");fs.symlinkSync(file,link);assert.throws(()=>readPrivate(link));
    fs.writeFileSync(file,Buffer.alloc(128*1024+1));assert.throws(()=>readPrivate(file));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test("manual CLI creates an exclusive blank private worksheet and reports pending without exposing observation references",()=>{
  const {spawnSync}=require("node:child_process");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"helixis-usability-cli-"));
  try{
    const checkout=path.join(dir,"checkout");fs.mkdirSync(checkout);
    const p=path.join(dir,"observations.json");
    const script=path.resolve(__dirname,"../scripts/validate-beta-usability.cjs");
    const env={...process.env,GITHUB_ACTIONS:"false",RENDER:"false",
      HELIXIS_RELEASE_EXPECTED_COMMIT:config.commit,HELIXIS_USABILITY_ENVIRONMENT_REF:config.environmentRef,
      HELIXIS_USABILITY_DEPLOYMENT_REF:config.deploymentRef};
    function run(args,overrides={}){return spawnSync(process.execPath,[script,...args],{
      cwd:checkout,env:{...env,...overrides},encoding:"utf8"});}
    assert.equal(run(["template",p,"--evaluators","3"],{GITHUB_ACTIONS:"true"}).status,1);
    assert.equal(run(["template",p,"--evaluators","3"],{RENDER:"true"}).status,1);
    assert.equal(fs.existsSync(p),false);
    assert.equal(run(["template",p,"--evaluators","3"]).status,0);
    assert.equal(fs.statSync(p).mode&0o777,0o600);
    const original=fs.readFileSync(p,"utf8");
    assert.equal(run(["template",p,"--evaluators","3"]).status,1);
    assert.equal(fs.readFileSync(p,"utf8"),original);
    const pending=run(["summarize",p]);
    assert.equal(pending.status,1);
    const s=JSON.parse(pending.stdout);
    assert.equal(s.status,"INCOMPLETE_OR_BLOCKED");
    assert.equal(s.humanUsabilityApproval,"NOT_ESTABLISHED");
    assert.equal(s.releaseDecision,"NOT_AUTHORIZED");
    assert.match(s.worksheetSha256,/^[a-f0-9]{64}$/);
    const invalid=run(["summarize",p],{HELIXIS_USABILITY_DEPLOYMENT_REF:"different-deploy"});
    assert.equal(invalid.status,1);assert.equal(invalid.stdout,"");assert.ok(!invalid.stderr.includes(p));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
