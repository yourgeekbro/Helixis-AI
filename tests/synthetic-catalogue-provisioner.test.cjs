const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {provisionSyntheticCatalogueCase,assignSyntheticCatalogueCase,revokeSyntheticCatalogueCase}
  =require("../.test-dist/lib/server/clinical/postgres-synthetic-catalogue-provisioner.js");
test("catalogue operator functions reject non-synthetic scope or invalid assignment before opening transactions",async()=>{
  let transactions=0;
  const db={transaction:async()=>{transactions++;throw Error("Unexpected DB access");}};
  const scope={tenantId:"synthetic-tenant",facilityId:"facility",subjectRef:"synthetic-"+randomUUID(),
    caseCode:"MEDICATION_CATALOGUE_V2:CAT-28",operatorRef:"synthetic-operator",confirmation:"ISOLATED_SYNTHETIC_DATABASE"};
  for(const bad of [{...scope,confirmation:"PRODUCTION"},{...scope,subjectRef:"patient-raw"},{...scope,caseCode:"MEDICATION_RECONCILIATION_V1"},{...scope,operatorRef:""},
    {...scope,caseCode:"MEDICATION_CATALOGUE_V2:CAT-31"}]) {
    await assert.rejects(()=>provisionSyntheticCatalogueCase(db,bad));
    await assert.rejects(()=>assignSyntheticCatalogueCase(db,{...bad,membershipId:"member",expiresAt:new Date().toISOString()}));
    await assert.rejects(()=>revokeSyntheticCatalogueCase(db,{...bad,membershipId:"member"}));
  }
  await assert.rejects(()=>assignSyntheticCatalogueCase(db,{...scope,membershipId:"",expiresAt:"invalid"}));
  await assert.rejects(()=>revokeSyntheticCatalogueCase(db,{...scope,membershipId:""}));
  assert.equal(transactions,0);
});
