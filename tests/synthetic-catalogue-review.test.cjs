const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {parseCatalogueReview,submitCatalogueReview,parseCatalogueReviewEntries,parseCatalogueReviewSummary}=require("../.test-dist/lib/server/clinical/synthetic-catalogue-review.js");
const {expectedSyntheticCataloguePublication}=require("../.test-dist/lib/server/clinical/synthetic-catalogue-publication.js");
const pub=expectedSyntheticCataloguePublication("MEDICATION_CATALOGUE_V2:CAT-28");
const now=Date.parse("2027-01-01T12:00:00Z");
const session={sessionRef:randomUUID(),revoked:false,principal:{issuer:"https://idp.synthetic.test",subject:"person",displayName:"Synthetic",authenticatedAt:new Date(now-60000).toISOString(),expiresAt:new Date(now+60000).toISOString()}};
const body={facilityId:"f1",subjectRef:"synthetic-"+randomUUID(),proofId:"CAT-28-g1-claim-proof-v2",requestId:randomUUID(),supersedesRequestId:null,
  outcome:"ACKNOWLEDGED",rationaleCode:"REVIEW_COMPLETED",correctionAssertionId:null,proposedStatus:null};
test("strict structured V2 assessment, explicit supersession and correction proposal shape",()=>{
  assert.deepEqual(parseCatalogueReview(body),body);
  const proposal={...body,outcome:"CORRECTION_PROPOSED",rationaleCode:"SOURCE_ASSERTION_DISPUTED",correctionAssertionId:"CAT-28-g1-a1",proposedStatus:"STOPPED"};
  assert.deepEqual(parseCatalogueReview(proposal),proposal);
  for(const v of [{...body,freeText:"not allowed"},{...body,proofId:"synthetic-medication-proof-v1"},{...body,supersedesRequestId:body.requestId},
    {...body,outcome:"ESCALATED",rationaleCode:"REVIEW_COMPLETED"},{...body,correctionAssertionId:"CAT-28-g1-a1"},
    {...proposal,proposedStatus:null},{...proposal,rationaleCode:"STALE_EVIDENCE"}])assert.equal(parseCatalogueReview(v),null);
});
test("strict audit shape binds the correction to the cited assertion",()=>{
  const row={proof_id:body.proofId,request_id:body.requestId,review_sequence:1,supersedes_request_id:null,actor_display_name:"Synthetic reviewer",
    outcome:"ACKNOWLEDGED",rationale_code:"REVIEW_COMPLETED",correction_assertion_id:null,proposed_status:null,recorded_at:new Date(now).toISOString()};
  assert.equal(parseCatalogueReviewEntries([row],pub)[0].requestId,body.requestId);
  assert.throws(()=>parseCatalogueReviewEntries([{...row,review_sequence:2}],pub));
  assert.throws(()=>parseCatalogueReviewEntries([{...row,proof_id:"CAT-29-g1-claim-proof-v2"}],pub));
  assert.throws(()=>parseCatalogueReviewEntries([{...row,outcome:"CORRECTION_PROPOSED",rationale_code:"SOURCE_ASSERTION_DISPUTED",
    correction_assertion_id:"CAT-28-g2-a1",proposed_status:"STOPPED"}],pub));
  const summary={proof_id:body.proofId,reviewer_count:2,disagreement:true,escalated:true,correction_proposed:false};
  assert.equal(parseCatalogueReviewSummary([summary],pub)[0].disagreement,true);
  assert.throws(()=>parseCatalogueReviewSummary([summary,summary],pub));
});
test("service checks live membership, evidence-read permission and recent MFA before storage",async()=>{
  const calls=[];
  const deps={memberships:{async findMembership(){return {organizationStatus:"ACTIVE",membership:{tenantId:"t1",membershipId:"m1",issuer:session.principal.issuer,subject:session.principal.subject,status:"ACTIVE",roleIds:["r1"],facilityIds:["f1"]}}},async isFacilityActive(){return true}},
    roles:{async findRoles(){return [{tenantId:"t1",roleId:"r1",status:"ACTIVE",permissions:["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review"]}]}},
    reviews:{async appendAuthorized(input){calls.push(input);return "CREATED"}}};
  const cookie="A".repeat(43);
  assert.equal(await submitCatalogueReview(session,cookie,"t1",body,deps,()=>now),"STEP_UP_REQUIRED");
  const mfa={...session,mfaAuthenticatedAt:new Date(now-1000).toISOString(),mfaMethod:"PASSKEY"};
  assert.equal(await submitCatalogueReview(mfa,undefined,"t1",body,deps,()=>now),"DENIED");
  assert.equal(await submitCatalogueReview(mfa,cookie,"t1",body,{...deps,roles:{async findRoles(){return [{tenantId:"t1",roleId:"r1",status:"ACTIVE",permissions:["clinical.patient_context.read","clinical.evidence.review"]}]}}},()=>now),"DENIED");
  assert.equal(calls.length,0);
  assert.equal(await submitCatalogueReview(mfa,cookie,"t1",body,deps,()=>now),"CREATED");
  assert.equal(calls[0].membershipId,"m1");
  assert.equal(calls[0].issuer,session.principal.issuer);
});
