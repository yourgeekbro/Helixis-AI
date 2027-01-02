// Validate the strictly aggregate CI result before retaining it. Never upload
// runner state, browser logs, credentials, clinical content, or database dumps.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const expectedScenarios={CONSISTENT:5,CONFLICT:5,COVERAGE:5,STALE:4,DUPLICATE:3,TEMPORAL_CHANGE:4,MULTI_MEDICATION:9};
const expectedChecks={identityAndOnboarding:true,reviewAndRevocation:true,allCatalogueCasesAndEncounterBriefs:true,
  responsiveLayoutSample:true,keyboardNavigationSample:true,dedicatedStagingDatabaseProfile:true,stagingOperatorManifest:true,restrictedWebRuntimePreflight:true,isolatedLogicalBackupRestore:true,restoredRlsAndLeastPrivilege:true,crossClusterRoleRestore:true,restoredMigrationIntegrity:true,copiedAdmissionRejected:true,rolePasswordsExcluded:true};
function validateStagingEvidence(value,sha){
  assert.deepEqual(Object.keys(value).sort(),["schemaVersion","result","scope","catalogueCases","claimChecks","scenarios","tests",
    "humanUsabilityValidated","realClinicalDataUsed","externalBetaReleased","runCommit","elapsedSeconds","temporaryServicesCleaned"].sort());
  assert.equal(value.schemaVersion,4);
  assert.equal(value.result,"PASSED");
  assert.equal(value.scope,"TEMPORARY_SYNTHETIC_CI_ONLY");
  assert.equal(value.catalogueCases,30);
  assert.deepEqual(value.scenarios,expectedScenarios);
  assert.equal(value.claimChecks,Object.values(expectedScenarios).reduce((a,b)=>a+b,0));
  assert.deepEqual(value.tests,expectedChecks);
  assert.equal(value.temporaryServicesCleaned,true);
  assert.equal(value.humanUsabilityValidated,false);
  assert.equal(value.realClinicalDataUsed,false);
  assert.equal(value.externalBetaReleased,false);
  assert.match(sha,/^[a-f0-9]{40}$/);
  assert.equal(value.runCommit,sha);
  assert.ok(Number.isInteger(value.elapsedSeconds)&&value.elapsedSeconds>0&&value.elapsedSeconds<=420);
}
if(require.main===module){
  const evidence=JSON.parse(fs.readFileSync(process.env.HELIXIS_STAGING_EVIDENCE_PATH,"utf8"));
  validateStagingEvidence(evidence,process.env.GITHUB_SHA);
  const summary=[
    "## Helixis P101 automated synthetic staging evidence",
    "- 30/30 fabricated cases; "+evidence.claimChecks+" independently specified claims and seven scenario categories.",
    "- Browser onboarding, identity, review, grant revocation, case/encounter, keyboard navigation and responsive samples passed.",
    "- Dedicated PostgreSQL staging migration/role profile, TLS operator manifest and restricted runtime preflight passed in CI.",
    "- Disposable cross-cluster logical database and role recovery, migration integrity, least-privilege/RLS, password exclusion and copied admission rejection passed.",
    "- Temporary services and backup removed. No raw data or secrets included in the artifact.",
    "- **Not validated:** human clinician usability, real-patient clinical performance, external identity/hosting, or external beta release.",
    "- Tested commit: `"+evidence.runCommit+"`."
  ].join("\n")+"\n";
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
  console.log("Aggregate synthetic staging report validated.");
}
module.exports={validateStagingEvidence};
