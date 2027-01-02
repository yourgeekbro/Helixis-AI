#!/usr/bin/env node
"use strict";
// Offline evaluator aid for A08 only. No network, app access, identity data,
// patient data, automatic approval or release. CI tests use fabricated inputs.
const fs=require("node:fs");
const path=require("node:path");
const {createHash}=require("node:crypto");
const TASKS=Object.freeze(Array.from({length:10},(_,i)=>"T"+String(i+1).padStart(2,"0")));
const outcomes=["UNASSISTED","HELPED","FAILED","NOT_ATTEMPTED"];
const checks=["MET","NOT_MET","NOT_OBSERVED"];
const severities=["CRITICAL","HIGH","MEDIUM","LOW"];
const sha=/^[a-f0-9]{40}$/;
const alias=/^[a-z][a-z0-9_-]{2,62}$/;
const ref=/^REF-[A-Z0-9]{4,24}$/;
const issueId=/^I[0-9]{3}$/;
const requireCheck=(v,m)=>{if(!v)throw Error(m)};
function shape(v,keys){
  requireCheck(v!==null&&typeof v==="object"&&!Array.isArray(v)&&
    Object.keys(v).sort().join()===keys.slice().sort().join(),"Unexpected or missing worksheet fields.");
}
function matches(v,re){return typeof v==="string"&&re.test(v);}
function timestamp(v,now){
  if(typeof v!=="string")return false;
  const n=Date.parse(v);
  return Number.isFinite(n)&&new Date(n).toISOString()===v&&n<=now;
}
function target(config){
  requireCheck(matches(config.commit,sha)&&matches(config.environmentRef,alias)&&
    matches(config.deploymentRef,alias),"Explicit reviewed candidate, environment and deployment aliases required.");
}
function template(config,count){
  target(config);
  requireCheck(Number.isInteger(count)&&count>=3&&count<=5,"Proposed evaluation cohort must contain three to five evaluators.");
  return {schemaVersion:1,scope:"HOSTED_SYNTHETIC_USABILITY_RECORD_ONLY",
    candidateCommit:config.commit,environmentRef:config.environmentRef,deploymentRef:config.deploymentRef,
    protocolApprovalRef:null,protocolRatifiedAt:null,plannedEvaluators:count,
    sessions:Array.from({length:count},(_,i)=>({
      evaluatorCode:"E"+String(i+1).padStart(2,"0"),observerCode:null,
      observedCommit:null,observedDeploymentRef:null,observedAt:null,
      keyboardOnly:false,narrowViewport:false,
      observations:TASKS.map(taskId=>({taskId,outcome:"NOT_ATTEMPTED",acceptanceCheck:"NOT_OBSERVED",
        elapsedSeconds:null,issueRefs:[]}))
    })),issues:[]};
}
function median(values){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),m=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2;
}
function summarize(record,config,now=Date.now()){
  target(config);
  requireCheck(Number.isFinite(now),"Invalid review time.");
  shape(record,["schemaVersion","scope","candidateCommit","environmentRef","deploymentRef","protocolApprovalRef",
    "protocolRatifiedAt","plannedEvaluators","sessions","issues"]);
  requireCheck(record.schemaVersion===1&&record.scope==="HOSTED_SYNTHETIC_USABILITY_RECORD_ONLY"&&
    record.candidateCommit===config.commit&&record.environmentRef===config.environmentRef&&
    record.deploymentRef===config.deploymentRef,"Worksheet is not bound to the reviewed deployment.");
  const ratified=matches(record.protocolApprovalRef,ref)&&timestamp(record.protocolRatifiedAt,now);
  requireCheck(ratified||(record.protocolApprovalRef===null&&record.protocolRatifiedAt===null),
    "Protocol approval reference/time must be both present or both pending.");
  requireCheck(Number.isInteger(record.plannedEvaluators)&&record.plannedEvaluators>=3&&record.plannedEvaluators<=5,
    "Invalid proposed cohort size.");
  requireCheck(Array.isArray(record.sessions)&&record.sessions.length===record.plannedEvaluators,
    "Planned evaluator rows must be retained, even if not attempted.");
  requireCheck(Array.isArray(record.issues)&&record.issues.length<=100,"Invalid issue register.");
  const issues=new Map(),issueCounts=Object.fromEntries(severities.map(s=>[s,{open:0,remediatedAndRetested:0}]));
  for(const item of record.issues){
    shape(item,["issueRef","severity","reportedAt","reportedCommit","evidenceRef","disposition","retest"]);
    requireCheck(matches(item.issueRef,issueId)&&!issues.has(item.issueRef)&&severities.includes(item.severity)&&
      timestamp(item.reportedAt,now)&&matches(item.reportedCommit,sha)&&matches(item.evidenceRef,ref),"Invalid or duplicate issue.");
    requireCheck(["OPEN","REMEDIATED_AND_RETESTED"].includes(item.disposition),"Invalid issue disposition.");
    if(item.disposition==="OPEN")requireCheck(item.retest===null,"Open issues cannot assert retest completion.");
    else{
      shape(item.retest,["candidateCommit","deploymentRef","observedAt","reviewerCode","evidenceRef","result"]);
      requireCheck(item.retest.candidateCommit===config.commit&&item.retest.deploymentRef===config.deploymentRef&&
        timestamp(item.retest.observedAt,now)&&Date.parse(item.retest.observedAt)>=Date.parse(item.reportedAt)&&
        matches(item.retest.reviewerCode,/^R[0-9]{2}$/)&&matches(item.retest.evidenceRef,ref)&&
        item.retest.result==="MET","Retest must be documented for the exact reviewed deployment after issue discovery.");
    }
    issues.set(item.issueRef,item);
    issueCounts[item.severity][item.disposition==="OPEN"?"open":"remediatedAndRetested"]++;
  }
  const perTask=Object.fromEntries(TASKS.map(taskId=>[taskId,{unassisted:0,helped:0,failed:0,notAttempted:0,
    acceptanceNotMetOrUnobserved:0,timed:0,medianSeconds:null}]));
  const times=Object.fromEntries(TASKS.map(taskId=>[taskId,[]]));
  const seen=new Set();
  let attempted=0,unassisted=0,helped=0,failed=0,notAttempted=0,acceptanceNotMetOrUnobserved=0,completedSessions=0;
  let keyboardObserved=false,narrowViewportObserved=false;
  for(const session of record.sessions){
    shape(session,["evaluatorCode","observerCode","observedCommit","observedDeploymentRef","observedAt",
      "keyboardOnly","narrowViewport","observations"]);
    requireCheck(matches(session.evaluatorCode,/^E[0-9]{2}$/)&&!seen.has(session.evaluatorCode)&&
      typeof session.keyboardOnly==="boolean"&&typeof session.narrowViewport==="boolean","Invalid or duplicate evaluator row.");
    seen.add(session.evaluatorCode);
    requireCheck(Array.isArray(session.observations)&&session.observations.length===TASKS.length,"All ten task rows are required.");
    const taskIds=new Set();
    let completed=true,anyAttempt=false;
    for(const obs of session.observations){
      shape(obs,["taskId","outcome","acceptanceCheck","elapsedSeconds","issueRefs"]);
      requireCheck(TASKS.includes(obs.taskId)&&!taskIds.has(obs.taskId)&&outcomes.includes(obs.outcome)&&
        checks.includes(obs.acceptanceCheck),"Invalid or duplicate task observation.");
      taskIds.add(obs.taskId);
      requireCheck(obs.elapsedSeconds===null||(Number.isInteger(obs.elapsedSeconds)&&obs.elapsedSeconds>0&&obs.elapsedSeconds<=14400),
        "Elapsed seconds must be an observed positive bounded integer or null.");
      requireCheck(Array.isArray(obs.issueRefs)&&obs.issueRefs.length<=100&&new Set(obs.issueRefs).size===obs.issueRefs.length&&
        obs.issueRefs.every(id=>issues.has(id)),"Unknown or duplicate issue reference.");
      if(obs.outcome==="NOT_ATTEMPTED")requireCheck(obs.acceptanceCheck==="NOT_OBSERVED"&&obs.elapsedSeconds===null,
        "Unattempted tasks cannot claim timing or observed acceptance.");
      else anyAttempt=true;
      if(obs.outcome==="FAILED"||obs.acceptanceCheck==="NOT_MET")requireCheck(obs.issueRefs.length>0,
        "Failed task or unmet acceptance check must have a recorded issue.");
      if(obs.outcome==="FAILED")requireCheck(obs.acceptanceCheck!=="MET","Failed task cannot claim acceptance met.");
      const passed=["UNASSISTED","HELPED"].includes(obs.outcome)&&obs.acceptanceCheck==="MET";
      completed&&=passed;
      const metric=perTask[obs.taskId];
      if(obs.outcome==="UNASSISTED"){unassisted++;metric.unassisted++;}
      else if(obs.outcome==="HELPED"){helped++;metric.helped++;}
      else if(obs.outcome==="FAILED"){failed++;metric.failed++;}
      else {notAttempted++;metric.notAttempted++;}
      if(obs.outcome!=="NOT_ATTEMPTED")attempted++;
      if(obs.acceptanceCheck!=="MET"){acceptanceNotMetOrUnobserved++;metric.acceptanceNotMetOrUnobserved++;}
      if(obs.elapsedSeconds!==null)times[obs.taskId].push(obs.elapsedSeconds);
    }
    if(anyAttempt){
      requireCheck(ratified&&matches(session.observerCode,/^O[0-9]{2}$/)&&session.observedCommit===config.commit&&
        session.observedDeploymentRef===config.deploymentRef&&timestamp(session.observedAt,now)&&
        Date.parse(session.observedAt)>=Date.parse(record.protocolRatifiedAt),
        "Attempted session requires ratified protocol, observer, timestamp and exact deployed revision.");
    }else requireCheck(session.observerCode===null&&session.observedCommit===null&&session.observedDeploymentRef===null&&
      session.observedAt===null&&!session.keyboardOnly&&!session.narrowViewport,"Unattempted session cannot claim observation.");
    if(completed){
      completedSessions++;
      keyboardObserved||=session.keyboardOnly;
      narrowViewportObserved||=session.narrowViewport;
    }
  }
  for(const taskId of TASKS){
    perTask[taskId].timed=times[taskId].length;
    perTask[taskId].medianSeconds=median(times[taskId]);
  }
  const blockers=[];
  if(!ratified)blockers.push("PROTOCOL_RATIFICATION_PENDING");
  if(completedSessions!==record.plannedEvaluators)blockers.push("INCOMPLETE_OR_UNSUCCESSFUL_TASKS");
  if(!keyboardObserved)blockers.push("KEYBOARD_ONLY_SAMPLE_MISSING");
  if(!narrowViewportObserved)blockers.push("NARROW_VIEWPORT_SAMPLE_MISSING");
  if(issueCounts.CRITICAL.open||issueCounts.HIGH.open)blockers.push("OPEN_CRITICAL_OR_HIGH_ISSUE");
  return {schemaVersion:1,scope:"HOSTED_SYNTHETIC_USABILITY_SUMMARY_ONLY",
    candidateCommit:config.commit,environmentRef:config.environmentRef,deploymentRef:config.deploymentRef,
    status:blockers.length?"INCOMPLETE_OR_BLOCKED":"OBSERVATIONS_COMPLETE_REVIEW_REQUIRED",
    protocolRatificationRecorded:ratified,plannedEvaluators:record.plannedEvaluators,completedSessions,
    tasks:{planned:record.plannedEvaluators*TASKS.length,attempted,unassisted,helped,failed,notAttempted,
      acceptanceNotMetOrUnobserved,unassistedRatePercent:attempted?Math.round(unassisted*1000/attempted)/10:null,
      timed: Object.values(times).reduce((n,x)=>n+x.length,0)},perTask,
    keyboardObserved,narrowViewportObserved,issues:issueCounts,blockers,
    humanUsabilityApproval:"NOT_ESTABLISHED",clinicalEffectivenessValidated:false,releaseDecision:"NOT_AUTHORIZED"};
}
function privatePath(raw,root){
  requireCheck(typeof raw==="string"&&path.isAbsolute(raw),"An absolute private file path is required.");
  const parent=fs.realpathSync(path.dirname(raw)),base=fs.realpathSync(root);
  const directory=fs.statSync(parent);
  requireCheck(directory.isDirectory()&&(directory.mode&0o077)===0&&directory.uid===process.getuid(),"An owner-only private directory is required.");
  const p=path.join(parent,path.basename(raw));
  const relative=path.relative(base,p);
  requireCheck(relative===".."||relative.startsWith(".."+path.sep)||path.isAbsolute(relative),"Private worksheets must stay outside the source checkout.");
  return p;
}
function readPrivate(p){
  const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
    const s=fs.fstatSync(fd);
    requireCheck(s.isFile()&&s.size<=128*1024&&s.size>0&&(s.mode&0o077)===0&&s.uid===process.getuid(),"Worksheet must be a bounded owner-only regular file.");
    const buffer=Buffer.alloc(128*1024+1);
    let length=0;
    while(length<buffer.length){const n=fs.readSync(fd,buffer,length,buffer.length-length,null);if(!n)break;length+=n;}
    requireCheck(length<=128*1024&&length===s.size,"Invalid or changing worksheet size.");
    const bytes=buffer.subarray(0,length);
    return {record:JSON.parse(bytes.toString("utf8")),sha256:createHash("sha256").update(bytes).digest("hex")};
  }finally{fs.closeSync(fd);}
}
function main(args,env,root=process.cwd()){
  requireCheck(env.GITHUB_ACTIONS!=="true"&&env.RENDER!=="true","This manual review tool is not a CI or hosted runtime operation.");
  const config={commit:env.HELIXIS_RELEASE_EXPECTED_COMMIT,environmentRef:env.HELIXIS_USABILITY_ENVIRONMENT_REF,
    deploymentRef:env.HELIXIS_USABILITY_DEPLOYMENT_REF};
  target(config);
  requireCheck((args.length===4&&args[0]==="template"&&args[2]==="--evaluators"&&/^[345]$/.test(args[3]))||
    (args.length===2&&args[0]==="summarize"),"Usage: staging:usability -- template /private/file.json --evaluators 3|4|5 OR summarize /private/file.json");
  const p=privatePath(args[1],root);
  if(args[0]==="template"){
    const value=template(config,Number(args[3]));
    fs.writeFileSync(p,JSON.stringify(value,null,2)+"\n",{mode:0o600,flag:"wx"});
    console.log("Blank worksheet created; no observation or approval recorded.");
    return;
  }
  const {record,sha256}=readPrivate(p);
  const summary=summarize(record,config);
  console.log(JSON.stringify({...summary,worksheetSha256:sha256},null,2));
  if(summary.blockers.length)process.exitCode=1;
}
module.exports={TASKS,template,summarize,privatePath,readPrivate,main};
if(require.main===module){
  try{main(process.argv.slice(2),process.env);}
  catch{console.error("Usability worksheet invalid or unreadable. Check exact target, task/issue schema, timestamps and private file controls; no approval reported.");process.exitCode=1;}
}
