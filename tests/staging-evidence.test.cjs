const test=require("node:test");
const assert=require("node:assert/strict");
const {validateStagingEvidence}=require("../scripts/validate-staging-evidence.cjs");
const sha="a".repeat(40);
const report={schemaVersion:4,result:"PASSED",scope:"TEMPORARY_SYNTHETIC_CI_ONLY",catalogueCases:30,claimChecks:35,
  scenarios:{CONSISTENT:5,CONFLICT:5,COVERAGE:5,STALE:4,DUPLICATE:3,TEMPORAL_CHANGE:4,MULTI_MEDICATION:9},
  tests:{identityAndOnboarding:true,reviewAndRevocation:true,allCatalogueCasesAndEncounterBriefs:true,responsiveLayoutSample:true,keyboardNavigationSample:true,dedicatedStagingDatabaseProfile:true,stagingOperatorManifest:true,restrictedWebRuntimePreflight:true,
    isolatedLogicalBackupRestore:true,restoredRlsAndLeastPrivilege:true,crossClusterRoleRestore:true,restoredMigrationIntegrity:true,copiedAdmissionRejected:true,rolePasswordsExcluded:true},
  humanUsabilityValidated:false,realClinicalDataUsed:false,externalBetaReleased:false,runCommit:sha,elapsedSeconds:180,temporaryServicesCleaned:true};
test("synthetic staging artifact binds all checks to the CI commit and never asserts external release",()=>{
  assert.doesNotThrow(()=>validateStagingEvidence(report,sha));
  for(const modification of [{schemaVersion:3},{catalogueCases:29},{claimChecks:34},{humanUsabilityValidated:true},{realClinicalDataUsed:true},
    {externalBetaReleased:true},{temporaryServicesCleaned:false},{runCommit:"b".repeat(40)},{payload:"not permitted"},
    {tests:{...report.tests,keyboardNavigationSample:false}},{tests:{...report.tests,stagingOperatorManifest:false}},{tests:{...report.tests,isolatedLogicalBackupRestore:false}},{tests:{...report.tests,crossClusterRoleRestore:false}},{tests:{...report.tests,restoredMigrationIntegrity:false}},{tests:{...report.tests,copiedAdmissionRejected:false}},{tests:{...report.tests,rolePasswordsExcluded:false}},{scenarios:{...report.scenarios,STALE:3}}])
    assert.throws(()=>validateStagingEvidence({...report,...modification},sha));
  assert.throws(()=>validateStagingEvidence(report,"local"));
});
