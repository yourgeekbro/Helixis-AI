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
  assert.deepEqual(h.calls,[{...input,membershipId:"m1",issuer:session.principal.issuer,subject:session.principal.subject,sessionRef:session.sessionRef,opaqueCookie:cookie,includeEvidence:true,includeReview:false,includeAudit:false}]);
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

test("review submission validates exact input, access, and recent MFA before storage",async()=>{
  const {submitSyntheticReview,parseSyntheticReview}=require("../.test-dist/lib/server/clinical/synthetic-review.js");
  const body={facilityId:input.facilityId,subjectRef,requestId:randomUUID(),outcome:"ACKNOWLEDGED",rationaleCode:"CONFLICTING_SOURCES"};
  const validSession={...session,mfaAuthenticatedAt:new Date(now-1000).toISOString(),mfaMethod:"PASSKEY"};
  const permissions=["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review"];
  const calls=[];
  const h=harness({permissions});
  const deps={...h.dependencies,reviews:{async appendAuthorized(q){calls.push(q);return "CREATED";}}};
  assert.equal(await submitSyntheticReview(session,cookie,input.tenantId,body,deps,()=>now),"STEP_UP_REQUIRED");
  assert.equal(await submitSyntheticReview({...validSession,mfaAuthenticatedAt:new Date(now-601000).toISOString()},cookie,input.tenantId,body,deps,()=>now),"STEP_UP_REQUIRED");
  assert.equal(await submitSyntheticReview(validSession,cookie,input.tenantId,{...body,actor:"spoof"},deps,()=>now),"INVALID");
  assert.equal(parseSyntheticReview({...body,rationaleCode:"free text"}),null);
  const restricted={...harness({permissions:permissions.slice(0,2)}).dependencies,reviews:deps.reviews};
  assert.equal(await submitSyntheticReview(validSession,cookie,input.tenantId,body,restricted,()=>now),"DENIED");
  assert.equal(calls.length,0);
  assert.equal(await submitSyntheticReview(validSession,cookie,input.tenantId,body,deps,()=>now),"CREATED");
  assert.deepEqual(calls,[{...body,tenantId:input.tenantId,membershipId:"m1",issuer:session.principal.issuer,subject:session.principal.subject,sessionRef:session.sessionRef,opaqueCookie:cookie}]);
});
test("audit history is independently permission-gated and stripped from case objects",async()=>{
  const reviewHistory=[{requestId:randomUUID(),actorDisplayName:"Synthetic",outcome:"ACKNOWLEDGED",rationaleCode:"CONFLICTING_SOURCES",recordedAt:new Date(now).toISOString()}];
  const selected={...row,reviewAllowed:true,alreadyReviewed:true,reviewHistory};
  const perms=["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review","clinical.audit.read"];
  const mfa={...session,mfaAuthenticatedAt:new Date(now-1000).toISOString(),mfaMethod:"TOTP"};
  const allowed=await resolveSyntheticClinicalWorkspace(mfa,cookie,input,harness({rows:[selected],permissions:perms}).dependencies,()=>now);
  assert.equal(allowed.reviewAllowed,true);assert.equal(allowed.alreadyReviewed,true);assert.deepEqual(allowed.reviewHistory,reviewHistory);
  assert.equal(allowed.cases[0].reviewHistory,undefined);
  const denied=await resolveSyntheticClinicalWorkspace(mfa,cookie,input,harness({rows:[selected]}).dependencies,()=>now);
  assert.equal(denied.reviewAllowed,false);assert.equal(denied.alreadyReviewed,false);assert.equal(denied.reviewHistory,null);
});

test("encounter requires an exact selected case and both permission checks",async()=>{
  const selected={...input,purpose:"ENCOUNTER"};
  const permissions=["clinical.patient_context.read","clinical.evidence.read","clinical.encounter.prepare"];
  const run=(h,i=selected)=>resolveSyntheticClinicalWorkspace(session,cookie,i,h.dependencies,()=>now);
  for(const opts of [{},{permissions:permissions.slice(1)},{permissions:[permissions[0],permissions[2]]}]) {
    const h=harness(opts);
    assert.deepEqual(await run(h),{ok:false,reason:"DENIED"});
    assert.equal(h.calls.length,0);
  }
  assert.deepEqual(await run(harness({permissions})),{ok:false,reason:"DENIED"});
  assert.deepEqual(await run(harness({permissions}),{...selected,subjectRef:undefined}),{ok:false,reason:"DENIED"});
  const allowed={...row,canPrepare:true};
  const h=harness({permissions,rows:[allowed]});
  const r=await run(h);
  assert.equal(h.calls[0].requireEncounter,true);
  assert.equal(r.encounter.conflicts.length,1);
  assert.equal(r.encounter.claimSupported,false);
  assert.equal(r.encounter.missingCoverage,2);
  assert.deepEqual(r.encounter.coverage.map(v=>v.records[0]?.completeness??"MISSING"),["MISSING","PARTIAL"]);
  assert.deepEqual(r.encounter.timeline.map(v=>v.assertedStatus),["STOPPED","ACTIVE"]);
  assert.equal(r.reviewHistory,null);
  assert.equal((await run(h,input)).encounter,null);
  assert.equal((await run(harness({permissions,rows:[{...allowed,publication:undefined}]}))).encounter,null);
  const malformed=expectedSyntheticPublication();
  malformed.proof.status="PROVEN";
  assert.deepEqual(await run(harness({permissions,rows:[{...allowed,publication:malformed}]})),{ok:false,reason:"UNAVAILABLE"});
});

test("directory projects progress only for permitted readers and reviewers",async()=>{
  const list={tenantId:input.tenantId,facilityId:input.facilityId};
  for(const [permissions,expected] of [
    [["clinical.patient_context.read"],undefined],
    [["clinical.patient_context.read","clinical.evidence.read"],"Published"],
    [["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review"],"Reviewed"],
  ]){
    const h=harness({permissions,rows:[{...row,progress:"Reviewed",reviewHistory:[{}],privateValue:true}]});
    const result=await resolveSyntheticClinicalWorkspace(session,cookie,list,h.dependencies,()=>now);
    assert.equal(result.ok,true);
    assert.equal(result.cases[0].progress,expected);
    assert.equal(result.cases[0].publication,undefined);
    assert.equal(result.cases[0].privateValue,undefined);
    assert.equal(result.cases[0].reviewHistory,undefined);
    assert.equal(h.calls[0].includeEvidence,false);
    assert.equal(h.calls[0].listEvidence,permissions.includes("clinical.evidence.read"));
  }
});

test("V2 selected cases expose every stored proof but never V1 review or raw list data",async()=>{
  const {expectedSyntheticCataloguePublication}=require("../.test-dist/lib/server/clinical/synthetic-catalogue-publication.js");
  const caseCode="MEDICATION_CATALOGUE_V2:CAT-28",cataloguePublication=expectedSyntheticCataloguePublication(caseCode);
  const selected={...row,caseCode,publication:undefined,cataloguePublication,canPrepare:true,reviewAllowed:true,alreadyReviewed:true};
  const permissions=["clinical.patient_context.read","clinical.evidence.read","clinical.encounter.prepare","clinical.evidence.review","clinical.audit.read"];
  const run=(rows,args=input,perms=permissions)=>resolveSyntheticClinicalWorkspace(session,cookie,args,harness({rows,permissions:perms}).dependencies,()=>now);
  const r=await run([selected]);
  assert.equal(r.ok,true);assert.equal(r.evidenceState,"PUBLISHED");assert.equal(r.reconciliation.groups.length,2);
  assert.deepEqual(r.proofs.map(item=>item.proof.status),["CONFLICTED","PROVEN"]);
  assert.equal(r.proof,null);assert.equal(r.reviewAllowed,false);assert.equal(r.alreadyReviewed,false);assert.equal(r.reviewHistory,null);
  const brief=await run([selected],{...input,purpose:"ENCOUNTER"});
  assert.equal(brief.ok,true);assert.equal(brief.encounter.conflicts.length,1);assert.equal(brief.encounter.expectedStatus,null);
  const list=await run([{...selected,progress:"To review"}],{tenantId:input.tenantId,facilityId:input.facilityId});
  assert.equal(list.ok,true);assert.equal(list.cases[0].cataloguePublication,undefined);assert.equal(list.cases[0].progress,"To review");assert.deepEqual(list.proofs,[]);
  const context=await run([selected],input,["clinical.patient_context.read"]);
  assert.equal(context.ok,true);assert.equal(context.evidenceState,"DENIED");assert.deepEqual(context.proofs,[]);
  assert.deepEqual(await run([{...selected,caseCode:"MEDICATION_CATALOGUE_V2:CAT-29"}]),{ok:false,reason:"UNAVAILABLE"});
  assert.deepEqual(await run([{...selected,publication:expectedSyntheticPublication()}]),{ok:false,reason:"UNAVAILABLE"});
  const missing=await run([{...selected,cataloguePublication:undefined}]);
  assert.equal(missing.evidenceState,"UNPUBLISHED");assert.deepEqual(missing.proofs,[]);
});
