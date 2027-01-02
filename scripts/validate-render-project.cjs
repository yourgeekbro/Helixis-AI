#!/usr/bin/env node
"use strict";
// Validate a privately completed *manual observation*, never dashboard access
// or proof of actual provider settings. No deploy/API/network operations.
const fs=require("node:fs");
const {serviceIdPattern}=require("./render-private-profile.cjs");
const requiredKeys=["NODE_VERSION","NODE_ENV","HOSTNAME","HELIXIS_RENDER_EXPECTED_SERVICE_ID",
  "HELIXIS_STAGING_WEB_TARGET_SHA256","HELIXIS_RELEASE_EXPECTED_COMMIT","HELIXIS_APP_ORIGIN",
  "HELIXIS_DATABASE_URL","HELIXIS_STAGING_DATABASE_CA_FILE","HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY",
  "HELIXIS_OIDC_ISSUER_URL","HELIXIS_OIDC_CLIENT_ID","HELIXIS_OIDC_CLIENT_AUTH_METHOD",
  "HELIXIS_OIDC_CLIENT_SECRET","HELIXIS_OIDC_REDIRECT_URI","HELIXIS_OIDC_MFA_AMR_VALUES"];
const optionalKeys=["HELIXIS_OIDC_TRANSACTION_TTL_SECONDS","HELIXIS_SESSION_TTL_SECONDS",
  "HELIXIS_OIDC_SCOPES","HELIXIS_OIDC_ALLOWED_ALGORITHMS","HELIXIS_OIDC_MAX_AUTH_AGE_SECONDS"];
const allKeys=new Set([...requiredKeys,...optionalKeys]);
const structuralFlags=["workspaceProjectEnvironmentMatch","regionPlanBudgetMatch","privateService",
  "repositoryMainMatch","nativeNode24Production","singleInstance","autoDeployDisabled",
  "previewsDisabled","noPublicEndpointOrCustomDomain","exactBuildAndStartCommands",
  "noPreDeployCommand","providerPortAndMetadataNotOverridden","approvedSecretFilePath",
  "approvedOidcClientConfig"];
const externalFlags=["dbaPreparedAndVerified","webTargetFingerprintApproved","privateDatabaseConnectivityVerified",
  "gatewayBoundaryApproved","idpAndMfaApproved","recoveryReviewed","independentReleaseReview"];
const stringFields=["serviceId","approvedServiceId","configuredCommit","approvedCommit","observedAt"];
const keys=["schemaVersion","scope",...stringFields,"environmentKeys",...structuralFlags,...externalFlags];
const sha=/^[0-9a-f]{40}$/;
const validDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
function nullableString(s,pattern){return s===null||(typeof s==="string"&&pattern.test(s));}
function review(record,now=Date.now()){
  if(!record||typeof record!=="object"||Array.isArray(record)||
    Object.keys(record).sort().join(",")!==keys.slice().sort().join(",")||
    record.schemaVersion!==1||record.scope!=="SYNTHETIC_BETA_RENDER_MANUAL_REVIEW"||
    !nullableString(record.serviceId,serviceIdPattern)||!nullableString(record.approvedServiceId,serviceIdPattern)||
    !nullableString(record.configuredCommit,sha)||!nullableString(record.approvedCommit,sha)||
    !(record.observedAt===null||validDate(record.observedAt))||
    [...structuralFlags,...externalFlags].some(k=>![true,false,null].includes(record[k]))||
    !(record.environmentKeys===null||(Array.isArray(record.environmentKeys)&&record.environmentKeys.length<=80&&
      record.environmentKeys.every(k=>typeof k==="string"&&/^[A-Z][A-Z0-9_]{0,127}$/.test(k))&&
      new Set(record.environmentKeys).size===record.environmentKeys.length)))
    throw Error("Invalid bounded review template; use sanitized fields only.");
  const check=(id,value)=>({id,status:value===null?"UNKNOWN":value?"PASS":"FAIL"});
  const equal=(a,b)=>a===null||b===null?null:a===b;
  const freshness=record.observedAt===null?null:Date.parse(record.observedAt)<=now&&now-Date.parse(record.observedAt)<=86400000;
  const checks=[
    check("freshObservation",freshness),
    check("exactApprovedService",equal(record.serviceId,record.approvedServiceId)),
    check("exactApprovedCommit",equal(record.configuredCommit,record.approvedCommit)),
    ...structuralFlags.map(k=>check(k,record[k])),
    check("requiredEnvironmentKeys",record.environmentKeys===null?null:requiredKeys.every(k=>record.environmentKeys.includes(k))),
    check("noUnexpectedOrPrivilegedEnvironmentKeys",record.environmentKeys===null?null:record.environmentKeys.every(k=>allKeys.has(k)))
  ];
  const external=externalFlags.map(k=>check(k,record[k]));
  const allPass=items=>items.every(x=>x.status==="PASS");
  return {scope:record.scope,configurationStatus:allPass(checks)?"MANUAL_CONFIGURATION_MATCHED":"BLOCKED",
    externalGateStatus:allPass(external)?"REPORTED_COMPLETE":"BLOCKED",deploymentDecision:"NOT_AUTHORIZED_BY_THIS_TOOL",checks,external};
}
module.exports={review,requiredKeys,structuralFlags,externalFlags};
if(require.main===module){
  try{
    if(process.argv.length!==3||!fs.statSync(process.argv[2]).isFile()||fs.statSync(process.argv[2]).size>16384)throw Error();
    const result=review(JSON.parse(fs.readFileSync(process.argv[2],"utf8")));
    console.log(JSON.stringify(result,null,2));
    if(result.configurationStatus==="BLOCKED"||result.externalGateStatus==="BLOCKED")process.exitCode=1;
  }catch{console.error("Render manual review rejected. Verify the bounded template; never include secrets.");process.exitCode=1;}
}
