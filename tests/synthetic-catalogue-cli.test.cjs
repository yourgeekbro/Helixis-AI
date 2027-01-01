const test=require("node:test");
const assert=require("node:assert/strict");
const {parseManifest,validateTarget,executeManifest}=require("../scripts/synthetic-catalogue.cjs");
const mode="ISOLATED_SYNTHETIC_DATABASE", database="helixis_synthetic_test";
const op={action:"PUBLISH",tenantId:"tenant",facilityId:"facility",subjectRef:"synthetic-00000000-0000-4000-8000-000000000001",caseCode:"MEDICATION_CATALOGUE_V2:CAT-01",operatorRef:"operator"};
const manifest={confirmation:mode,database,operations:[op]};
test("operator manifest is exact, bounded and refuses extra clinical data",()=>{
  assert.deepEqual(parseManifest(JSON.stringify(manifest)),manifest);
  for(const m of [{...manifest,confirmation:"PRODUCTION"},{...manifest,database:"postgres"},{...manifest,operations:[]},
    {...manifest,operations:Array(91).fill(op)},{...manifest,operations:[{...op,patientName:"unexpected"}]},
    {...manifest,operations:[{...op,action:"ASSIGN"}]},{...manifest,operations:[{...op,action:"DELETE"}]}])
    assert.throws(()=>parseManifest(JSON.stringify(m)));
});
test("operator target restricts the exact disposable loopback database",()=>{
  assert.match(validateTarget("postgres://operator:secret@127.0.0.1:5432/"+database,database),/127.0.0.1/);
  for(const target of ["postgres://operator:secret@example.com/"+database,"postgres://operator:secret@localhost/other",
    "postgres://operator:secret@localhost/"+database+"?host=remote.example","postgres://operator@localhost/"+database])
    assert.throws(()=>validateTarget(target,database));
});
test("batch executes explicit actions on one pinned transaction and stops on error",async()=>{
  const tx={query:async()=>({rows:[]})},calls=[];
  const db={transaction:async work=>{calls.push("BEGIN");try{const r=await work(tx);calls.push("COMMIT");return r}catch(e){calls.push("ROLLBACK");throw e}}};
  const actions={provisionSyntheticCatalogueCase:async(pinned,input)=>{assert.equal(input.confirmation,mode);assert.equal(await pinned.transaction(x=>x),tx);calls.push("PUBLISH");return "PUBLISHED";},
    assignSyntheticCatalogueCase:async()=>{calls.push("ASSIGN");throw Error("deny");},
    revokeSyntheticCatalogueCase:async()=>{calls.push("REVOKE");return "REVOKED";}};
  const r=await executeManifest(db,manifest,actions);
  assert.equal(r[0].result,"PUBLISHED");assert.deepEqual(calls,["BEGIN","PUBLISH","COMMIT"]);
  calls.length=0;
  await assert.rejects(()=>executeManifest(db,{...manifest,operations:[op,{...op,action:"ASSIGN"},{...op,action:"REVOKE"}]},actions),/deny/);
  assert.deepEqual(calls,["BEGIN","PUBLISH","ASSIGN","ROLLBACK"]);
});
