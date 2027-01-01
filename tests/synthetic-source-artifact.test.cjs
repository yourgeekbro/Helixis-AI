const test=require("node:test");
const assert=require("node:assert/strict");
const {readSyntheticSourceArtifact,syntheticSourceContract,validateSyntheticImportProvenance}=require("../.test-dist/lib/server/integration/synthetic-source-artifact.js");
const {expectedSyntheticPublication}=require("../.test-dist/lib/server/clinical/synthetic-evidence-publication.js");
test("fixed local artifact decodes to the independently established fabricated clinical catalogue",()=>{
  const result=readSyntheticSourceArtifact();
  assert.deepEqual(result.publication,expectedSyntheticPublication());
  assert.equal(result.publication.proof.status,"CONFLICTED");
  assert.equal(result.payloadDigest,"sha256:5803cb6e2cf2f515fa6cb7ba212dd94f0951515ecbca3bef7a571efb847275fe");
  assert.equal(syntheticSourceContract.artifactDigest,"sha256:cc0a7f93af01a121fb9573672fdd5cb306cb4522679bdf543c1445f316658712");
  for(const value of ["{}",JSON.stringify(result.publication),"patient-data",null]) assert.throws(()=>readSyntheticSourceArtifact(value),/ARTIFACT_MISMATCH/);
});
test("only fixed payload digest and matched receipt/import identifiers are accepted in the web projection",()=>{
  const v={receiptId:"synthetic-receipt-"+"a".repeat(64),importId:"synthetic-import-"+"a".repeat(64),payloadDigest:readSyntheticSourceArtifact().payloadDigest};
  assert.deepEqual(validateSyntheticImportProvenance(v),v);
  assert.throws(()=>validateSyntheticImportProvenance({...v,importId:"synthetic-import-"+"b".repeat(64)}));
  assert.throws(()=>validateSyntheticImportProvenance({...v,payloadDigest:"sha256:"+"a".repeat(64)}));
});
