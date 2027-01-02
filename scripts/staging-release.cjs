#!/usr/bin/env node
"use strict";
// Exact candidate binding for a synthetic beta package. No credentials,
// runtime configuration, environment URLs, or patient data in the marker.
const fs=require("node:fs");
const path=require("node:path");
const {spawnSync,execFileSync}=require("node:child_process");
const stage=require("./staging-database.cjs");
const {assertRenderPrivate}=require("./render-private-profile.cjs");
const {loadMigrationManifest}=require("./migrate.cjs");
const {prepareStandalone}=require("./prepare-standalone.cjs");
const shaPattern=/^[0-9a-f]{40}$/;
const hashPattern=/^[0-9a-f]{64}$/;
class ReleaseCheckError extends Error{}
const requireCheck=(value,message)=>{if(!value)throw new ReleaseCheckError(message)};
const markerName="helixis-release.json";
const markerPath=sha=>"/_next/static/"+sha+"/"+markerName;
function expectedRevision(env) {
  const expected=env.HELIXIS_RELEASE_EXPECTED_COMMIT||(env.GITHUB_ACTIONS==="true"?env.GITHUB_SHA:undefined);
  requireCheck(shaPattern.test(expected||""),"Explicit approved full commit SHA is required.");
  if(env.RENDER==="true"||env.RENDER_GIT_COMMIT)requireCheck(env.RENDER_GIT_COMMIT===expected,"Render revision does not match the approved commit.");
  if(env.GITHUB_ACTIONS==="true")requireCheck(env.GITHUB_SHA===expected,"CI revision does not match the expected commit.");
  return expected;
}
function checkedRevision(env,root=process.cwd(),clean=true) {
  assertRenderPrivate(env);
  const expected=expectedRevision(env);
  // A native Git checkout, when available, must agree with provider metadata.
  // Render may omit .git from the runtime checkout; only explicit provider
  // commit metadata may substitute for it, never an arbitrary environment SHA.
  if(fs.existsSync(path.join(root,".git"))){
    const git=(args)=>execFileSync("git",args,{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
    requireCheck(git(["rev-parse","HEAD"])===expected,"Source checkout does not match the approved commit.");
    if(clean)requireCheck(!git(["status","--porcelain","--untracked-files=normal"]),"Build requires a clean source checkout.");
  }else requireCheck(env.RENDER_GIT_COMMIT===expected&&env.RENDER==="true","No verified checkout or Render revision metadata.");
  return expected;
}
function validateMarker(value,expected,manifestSha) {
  requireCheck(value&&Object.keys(value).sort().join()==="commit,manifestSha256,nodeMajor,schemaVersion,scope"&&
    value.schemaVersion===1&&value.scope==="SYNTHETIC_CLOSED_BETA_BUILD"&&
    shaPattern.test(expected)&&value.commit===expected&&hashPattern.test(value.manifestSha256||"")&&
    (!manifestSha||value.manifestSha256===manifestSha)&&value.nodeMajor===24,"Release marker mismatch.");
  return value;
}
function manifestDigest(){return stage.migrationDigest(loadMigrationManifest().migrations);}
function readPackagedMarker(expected,root=process.cwd()) {
  const output=path.join(root,".next","standalone");
  requireCheck(fs.readFileSync(path.join(output,".next","BUILD_ID"),"utf8").trim()===expected,"Standalone build identifier mismatch.");
  const markerFile=path.join(output,".next","static",expected,markerName);
  requireCheck(fs.statSync(markerFile).size<=1024,"Release marker oversized.");
  return validateMarker(JSON.parse(fs.readFileSync(markerFile,"utf8")),expected,manifestDigest());
}
function checkRelease(env,root=process.cwd()){
  requireCheck(process.versions.node.split(".")[0]==="24","Node.js 24 LTS required.");
  const expected=checkedRevision(env,root,false);
  return readPackagedMarker(expected,root);
}
function buildRelease(env,root=process.cwd()) {
  requireCheck(process.versions.node.split(".")[0]==="24","Node.js 24 LTS required.");
  const expected=checkedRevision(env,root);
  // Set the build ID before Next compiles. Do not accept a separately supplied
  // build ID or a marker stamped after building an unrelated checkout.
  const build=spawnSync("npm",["run","build"],{cwd:root,stdio:"inherit",
    env:{...env,HELIXIS_RELEASE_BUILD_COMMIT:expected}});
  requireCheck(build.status===0,"Release build failed.");
  requireCheck(fs.readFileSync(path.join(root,".next","BUILD_ID"),"utf8").trim()===expected,"Build did not use the reviewed identifier.");
  const marker={schemaVersion:1,scope:"SYNTHETIC_CLOSED_BETA_BUILD",commit:expected,manifestSha256:manifestDigest(),nodeMajor:24};
  const directory=path.join(root,".next","static",expected);
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,markerName),JSON.stringify(marker)+"\n",{mode:0o644});
  prepareStandalone(root);
  return readPackagedMarker(expected,root);
}
module.exports={expectedRevision,checkedRevision,validateMarker,markerPath,manifestDigest,readPackagedMarker,checkRelease,buildRelease};
if(require.main===module){
  try{
    requireCheck(process.argv.length===3&&["build","check"].includes(process.argv[2]),"Usage: staging-release build|check");
    const marker=process.argv[2]==="build"?buildRelease(process.env):checkRelease(process.env);
    console.log(JSON.stringify(marker));
  }catch(error){console.error("Synthetic beta release build/check failed. "+(error instanceof ReleaseCheckError?error.message:"Verify the exact approved source revision and standalone package."));process.exitCode=1;}
}
