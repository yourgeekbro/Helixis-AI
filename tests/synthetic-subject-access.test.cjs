const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolveSyntheticClinicalWorkspace, syntheticCaseCode } = require("../.test-dist/lib/server/clinical/synthetic-subject-access.js");
const {expectedSyntheticPublication, validateSyntheticPublication} = require("../.test-dist/lib/server/clinical/synthetic-evidence-publication.js");
const now = Date.parse("2027-01-01T12:00:00Z");
const subjectRef = "synthetic-" + randomUUID();
const session = { sessionRef:randomUUID(), revoked:false, principal:{issuer:"https://idp.synthetic.test",subject:"person",displayName:"Synthetic",authenticatedAt:new Date(now-60000).toISOString(),expiresAt:new Date(now+60000).toISOString()} };
const input={tenantId:"tenant-one",facilityId:"facility-one",subjectRef};
const cookie="A".repeat(43);
const row={subjectRef,facilityId:input.facilityId,caseCode:syntheticCaseCode,canReadEvidence:true,publication:expectedSyntheticPublication()};
function harness(options={}) {
  const calls=[];
  const memberships={
    async findMembership() {return {organizationStatus:options.org || "ACTIVE",membership:{
      tenantId:input.tenantId,membershipId:"m1",issuer:session.principal.issuer,subject:session.principal.subject,
      status:options.member || "ACTIVE",roleIds:["clinician"],facilityIds:options.facilities || [input.facilityId]
    }}},
    async isFacilityActive(){return options.facilityActive!==false},
  };
  const roles={async findRoles(){return [{tenantId:input.tenantId,roleId:"clinician",status:"ACTIVE",permissions:options.permissions || ["clinical.patient_context.read","clinical.evidence.read"]}]}};
  const subjects={async readAuthorizedCases(q){calls.push(q);if(options.fail)throw Error("private");return options.rows || [row]}};
  return {calls,dependencies:{memberships,roles,subjects}};
}
test("selected synthetic subject is reconciled only after exact membership, facility, subject and evidence grants",async()=>{
  const h=harness();
  const r=await resolveSyntheticClinicalWorkspace(session,cookie,input,h.dependencies,()=>now);
  assert.equal(r.ok,true);assert.equal(r.cases.length,1);
  assert.equal(r.reconciliation.groups[0].assessment.state,"CONFLICTED");
  assert.equal(r.evidenceState,"PUBLISHED");assert.equal(r.proof.status,"CONFLICTED");assert.equal(r.cases[0].publication,undefined);
  assert.equal(r.reconciliation.groups[0].review.coverage,"NEEDS_REVIEW");
  assert.deepEqual(h.calls,[{...input,membershipId:"m1",issuer:session.principal.issuer,subject:session.principal.subject,sessionRef:session.sessionRef,opaqueCookie:cookie,includeEvidence:true}]);
  const list=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:input.tenantId,facilityId:input.facilityId},h.dependencies,()=>now);
  assert.equal(list.ok,true);assert.equal(list.reconciliation,null);
});
test("denied session, tenant, facility and permission never reach subject repository",async()=>{
  for (const [s,c,i,opts] of [
    [{...session,revoked:true},cookie,input,{}],
    [session,undefined,input,{}],
    [session,cookie,{...input,subjectRef:"real-patient"},{}],
    [session,cookie,{...input,tenantId:"other-tenant"},{}],
    [session,cookie,input,{org:"PENDING_REVIEW"}],
    [session,cookie,input,{member:"SUSPENDED"}],
    [session,cookie,input,{facilityActive:false}],
    [session,cookie,input,{facilities:[]}],
    [session,cookie,input,{permissions:["clinical.evidence.read"]}],
  ]) {
    const h=harness(opts);
    assert.deepEqual(await resolveSyntheticClinicalWorkspace(s,c,i,h.dependencies,()=>now),{ok:false,reason:"DENIED"});
    assert.equal(h.calls.length,0);
  }
});
test("case grant or current evidence permission cannot be inferred; failure and malformed projections fail closed",async()=>{
  for (const rows of [[],[{...row,facilityId:"other-facility"}],[{...row,subjectRef:"synthetic-"+randomUUID()}],[row,row]]) {
    const h=harness({rows});
    assert.deepEqual(await resolveSyntheticClinicalWorkspace(session,cookie,input,h.dependencies,()=>now),{ok:false,reason:"DENIED"});
  }
  for(const opts of [{permissions:["clinical.patient_context.read"]},{rows:[{...row,canReadEvidence:false}]}]){
    const h=harness(opts);
    const r=await resolveSyntheticClinicalWorkspace(session,cookie,input,h.dependencies,()=>now);
    assert.equal(r.ok,true);assert.equal(r.reconciliation,null);
  }
  const h=harness({fail:true});
  assert.deepEqual(await resolveSyntheticClinicalWorkspace(session,cookie,input,h.dependencies,()=>now),{ok:false,reason:"UNAVAILABLE"});
});

test("unpublished or malformed snapshots cannot render a fixture substitute",async()=>{
  const h=harness({rows:[{...row,publication:undefined}]});
  const r=await resolveSyntheticClinicalWorkspace(session,cookie,input,h.dependencies,()=>now);
  assert.equal(r.ok,true);assert.equal(r.evidenceState,"UNPUBLISHED");assert.equal(r.proof,null);assert.equal(r.reconciliation,null);
  const bad=expectedSyntheticPublication();bad.proof.status="PROVEN";
  assert.throws(()=>validateSyntheticPublication(bad));
  const broken=harness({rows:[{...row,publication:bad}]});
  assert.deepEqual(await resolveSyntheticClinicalWorkspace(session,cookie,input,broken.dependencies,()=>now),{ok:false,reason:"UNAVAILABLE"});
});
