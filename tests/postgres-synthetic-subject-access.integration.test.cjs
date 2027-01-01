const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { Client } = require("pg");
const { PostgresSyntheticSubjectAccessRepository } = require("../.test-dist/lib/server/clinical/postgres-synthetic-subject-access.js");
const { PostgresOrganizationAccessRepository } = require("../.test-dist/lib/server/auth/postgres-organization-access-repository.js");
const { resolveSyntheticClinicalWorkspace } = require("../.test-dist/lib/server/clinical/synthetic-subject-access.js");
const { provisionSyntheticEvidence } = require("../.test-dist/lib/server/clinical/postgres-synthetic-evidence-provisioner.js");
const {PostgresSyntheticReviewRepository}=require("../.test-dist/lib/server/clinical/postgres-synthetic-review.js");
const {submitSyntheticReview}=require("../.test-dist/lib/server/clinical/synthetic-review.js");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("synthetic subject grants are exact to tenant, facility, identity and live session; lifecycle revokes access", {skip:!databaseUrl}, async()=>{
  const client=new Client({connectionString:databaseUrl});
  const role="helixis_synthetic_access_"+process.pid;
  const tenant="synthetic-tenant-"+randomUUID(), otherTenant="synthetic-tenant-"+randomUUID();
  const facility="facility-one", otherFacility="facility-two", membership="membership-one", otherMember="membership-other";
  const ref=()=> "synthetic-"+randomUUID();
  const active=ref(), unrelated=ref(), elsewhere=ref(), crossTenant=ref(), expired=ref(), revoked=ref(), future=ref(), retired=ref();
  const issuer="https://synthetic.test/"+randomUUID(), subject="synthetic-person", otherSubject="other-person";
  const cookie=randomBytes(32).toString("base64url"), sessionRef=randomUUID();
  const digest=createHash("sha256").update(cookie).digest("hex");
  const now=new Date(), earlier=new Date(now.getTime()-7200000), later=new Date(now.getTime()+7200000);
  const past=new Date(now.getTime()-3600000), futureAt=new Date(now.getTime()+3600000);
  const tx={query:(sql,params)=>client.query(sql,params)};
  const db={query:tx.query,transaction:async work=>work(tx)};
  const subjects=new PostgresSyntheticSubjectAccessRepository(db);
  const reviews=new PostgresSyntheticReviewRepository(db);
  const repo=new PostgresOrganizationAccessRepository(db);
  const query={tenantId:tenant,facilityId:facility,membershipId:membership,issuer,subject,sessionRef,opaqueCookie:cookie};
  const session={sessionRef,revoked:false,principal:{issuer,subject,displayName:"Synthetic person",authenticatedAt:earlier.toISOString(),expiresAt:later.toISOString()}};
  const list=() => subjects.readAuthorizedCases(query);
  const setRuntime=()=>client.query("SET LOCAL ROLE "+role);
  const setAdmin=()=>client.query("RESET ROLE");
  async function makeCase(t,f,r,status="ACTIVE"){
    await client.query("INSERT INTO helixis_synthetic_clinical_subjects(tenant_id,facility_id,subject_ref,case_code,status) VALUES($1,$2,$3,'MEDICATION_RECONCILIATION_V1',$4)",[t,f,r,status]);
  }
  async function grant(t,f,r,m,start=past,end=later,revokedAt=null){
    await client.query("INSERT INTO helixis_synthetic_clinical_subject_grants(tenant_id,facility_id,subject_ref,membership_id,valid_from,expires_at,revoked_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[t,f,r,m,start,end,revokedAt]);
  }
  await client.connect();
  try {
    await client.query("BEGIN");
    for(const file of ["0001_review_decisions.sql","0002_clinical_evidence.sql","0003_claim_proofs.sql","0008_oidc_sessions.sql","0009_tenant_authorization.sql","0037_synthetic_clinical_subject_access.sql","0038_synthetic_evidence_publications.sql","0039_synthetic_review_events.sql"])
      await client.query(fs.readFileSync("db/migrations/"+file,"utf8"));
    await client.query("CREATE ROLE "+role+" NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO "+role);
    await client.query("GRANT SELECT ON helixis_web_sessions,helixis_organizations,helixis_organization_facilities,helixis_organization_memberships,helixis_organization_roles,helixis_membership_roles,helixis_membership_facilities,helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants,helixis_synthetic_evidence_publications TO "+role);
    await client.query("GRANT SELECT, INSERT ON helixis_synthetic_review_events TO "+role);
    for(const t of [tenant,otherTenant]){
      await client.query("INSERT INTO helixis_organizations(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) VALUES($1,'Synthetic','HOSPITAL','ACTIVE',$2,$3,$4,$4)",[t,issuer,subject,now]);
      for(const f of [facility,otherFacility]) await client.query("INSERT INTO helixis_organization_facilities(tenant_id,facility_id,name,status,time_zone,created_at,updated_at) VALUES($1,$2,'Synthetic','ACTIVE','UTC',$3,$3)",[t,f,now]);
      for(const [m,s] of [[membership,subject],[otherMember,otherSubject]]){
        await client.query("INSERT INTO helixis_organization_memberships(tenant_id,membership_id,issuer,subject,status,created_at,updated_at) VALUES($1,$2,$3,$4,'ACTIVE',$5,$5)",[t,m,issuer,s,now]);
        for(const f of [facility,otherFacility]) await client.query("INSERT INTO helixis_membership_facilities VALUES($1,$2,$3)",[t,m,f]);
      }
      await client.query("INSERT INTO helixis_organization_roles(tenant_id,role_id,name,permissions,system_managed,status) VALUES($1,'clinician','Synthetic clinician',$2,false,'ACTIVE')",[t,["clinical.patient_context.read","clinical.evidence.read"]]);
      for(const m of [membership,otherMember]) await client.query("INSERT INTO helixis_membership_roles VALUES($1,$2,'clinician')",[t,m]);
    }
    await client.query("INSERT INTO helixis_web_sessions(session_ref,session_token_digest,issuer,subject,display_name,authenticated_at,token_expires_at,issued_at,expires_at,last_authenticated_at) VALUES($1,$2,$3,$4,'Synthetic person',$5,$6,$5,$6,$5)",[sessionRef,digest,issuer,subject,earlier,later]);
    for(const r of [active,unrelated,expired,revoked,future]) await makeCase(tenant,facility,r);
    await makeCase(tenant,facility,retired,"RETIRED");await makeCase(tenant,otherFacility,elsewhere);await makeCase(otherTenant,facility,crossTenant);
    await grant(tenant,facility,active,membership);await grant(tenant,facility,unrelated,otherMember);
    await grant(tenant,facility,expired,membership,earlier,past);
    await grant(tenant,facility,revoked,membership,past,later,now);
    await grant(tenant,facility,future,membership,futureAt,later);
    await grant(tenant,facility,retired,membership);
    await grant(tenant,otherFacility,elsewhere,membership);await grant(otherTenant,facility,crossTenant,membership);
    // Cross-facility foreign key mismatch is denied.
    await client.query("SAVEPOINT invalid_grant");
    await assert.rejects(()=>grant(tenant,otherFacility,active,otherMember),e=>e.code==="23503");
    await client.query("ROLLBACK TO SAVEPOINT invalid_grant");
    assert.equal((await client.query("SELECT has_table_privilege($1,'helixis_synthetic_clinical_subject_grants','INSERT') AS allowed",[role])).rows[0].allowed,false);
    await setRuntime();
    const unpublished=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:facility,subjectRef:active},{memberships:repo,roles:repo,subjects});
    assert.equal(unpublished.ok,true);assert.equal(unpublished.evidenceState,"UNPUBLISHED");assert.equal(unpublished.reconciliation,null);
    await setAdmin();
    const scope={tenantId:tenant,subjectRef:active,confirmation:"SYNTHETIC_ONLY"};
    // A real transaction adapter is required; this test runs inside a rollback-only fixture transaction.
    assert.equal(await provisionSyntheticEvidence(db,scope),"PUBLISHED");
    assert.equal(await provisionSyntheticEvidence(db,scope),"ALREADY_PUBLISHED");
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_medication_assertions WHERE tenant_id=$1 AND subject_ref=$2",[tenant,active])).rows[0].n,2);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_claim_proofs WHERE tenant_id=$1 AND subject_ref=$2",[tenant,active])).rows[0].n,1);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_claim_proof_assertions WHERE tenant_id=$1 AND subject_ref=$2",[tenant,active])).rows[0].n,2);
    await client.query("SAVEPOINT immutable_publication");
    await assert.rejects(()=>client.query("UPDATE helixis_synthetic_evidence_publications SET snapshot='{}' WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT immutable_publication");
    for (const table of ["helixis_evidence_sources","helixis_medication_assertions","helixis_evidence_coverage","helixis_claim_proofs","helixis_claim_proof_assertions"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,table])).rows[0].allowed,false);
    }
    for (const privilege of ["INSERT","UPDATE","DELETE","TRUNCATE"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,'helixis_synthetic_evidence_publications',$2) AS allowed",[role,privilege])).rows[0].allowed,false);
    }
    await setRuntime();
    await client.query("SELECT set_config('helixis.tenant_id','',true)");
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_clinical_subjects")).rowCount,0);
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_clinical_subject_grants")).rowCount,0);
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_evidence_publications")).rowCount,0);
    const expected=[{subjectRef:active,facilityId:facility,caseCode:"MEDICATION_RECONCILIATION_V1",canReadEvidence:true}];
    assert.deepEqual(await list(),expected);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,subjectRef:unrelated}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,subjectRef:elsewhere}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,subjectRef:crossTenant}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,membershipId:otherMember,subject:otherSubject}),[]);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,opaqueCookie:randomBytes(32).toString("base64url")}),[]);
    const actual=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:facility,subjectRef:active},{memberships:repo,roles:repo,subjects});
    assert.equal(actual.ok,true);assert.equal(actual.reconciliation.groups[0].assessment.state,"CONFLICTED");
    assert.equal(actual.evidenceState,"PUBLISHED");assert.equal(actual.proof.status,"CONFLICTED");
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:unrelated,includeEvidence:true})).length,0);
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:active,includeEvidence:false}))[0].publication,undefined);
    const reviewBody={facilityId:facility,subjectRef:active,requestId:randomUUID(),outcome:"ACKNOWLEDGED",rationaleCode:"CONFLICTING_SOURCES"};
    const reviewInput={...query,...reviewBody};
    const reviewDeps={memberships:repo,roles:repo,reviews};
    assert.equal(await reviews.appendAuthorized(reviewInput),"DENIED");
    await setAdmin();
    const permissions=["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review","clinical.audit.read"];
    await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,permissions]);
    await setRuntime();
    assert.equal(await reviews.appendAuthorized(reviewInput),"DENIED"); // no MFA
    await setAdmin();
    await client.query("UPDATE helixis_web_sessions SET mfa_authenticated_at=now()-interval '11 minutes',mfa_method='PASSKEY' WHERE session_ref=$1",[sessionRef]);
    await setRuntime();
    assert.equal(await reviews.appendAuthorized(reviewInput),"DENIED"); // stale MFA
    await setAdmin();
    await client.query("UPDATE helixis_web_sessions SET mfa_authenticated_at=now(),mfa_method='PASSKEY' WHERE session_ref=$1",[sessionRef]);
    await setRuntime();
    const mfaSession={...session,mfaAuthenticatedAt:now.toISOString(),mfaMethod:"PASSKEY"};
    assert.equal(await reviews.appendAuthorized({...reviewInput,subjectRef:unrelated}),"DENIED");
    assert.equal(await reviews.appendAuthorized({...reviewInput,subjectRef:elsewhere}),"DENIED");
    assert.equal(await reviews.appendAuthorized({...reviewInput,subjectRef:crossTenant}),"DENIED");
    assert.equal(await reviews.appendAuthorized({...reviewInput,opaqueCookie:randomBytes(32).toString("base64url")}),"DENIED");
    assert.equal(await submitSyntheticReview(mfaSession,cookie,tenant,reviewBody,reviewDeps),"CREATED");
    assert.equal(await submitSyntheticReview(mfaSession,cookie,tenant,reviewBody,reviewDeps),"REPLAYED");
    assert.equal(await reviews.appendAuthorized({...reviewInput,outcome:"DEFERRED"}),"CONFLICT");
    assert.equal(await reviews.appendAuthorized({...reviewInput,requestId:randomUUID()}),"CONFLICT");
    const checked=await resolveSyntheticClinicalWorkspace(mfaSession,cookie,{tenantId:tenant,facilityId:facility,subjectRef:active},{memberships:repo,roles:repo,subjects});
    assert.equal(checked.ok,true);assert.equal(checked.alreadyReviewed,true);assert.equal(checked.reviewHistory.length,1);
    assert.equal(checked.reviewHistory[0].actorDisplayName,"Synthetic person");assert.equal(checked.reviewHistory[0].requestId,reviewBody.requestId);
    assert.equal(checked.proof.status,"CONFLICTED");
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:active,includeEvidence:true,includeAudit:false}))[0].reviewHistory,undefined);
    await client.query("SELECT set_config('helixis.tenant_id',$1,true)",[otherTenant]);
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_review_events")).rowCount,0);
    await setAdmin();
    for(const privilege of ["UPDATE","DELETE","TRUNCATE"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,'helixis_synthetic_review_events',$2) AS allowed",[role,privilege])).rows[0].allowed,false);
    }
    await client.query("SAVEPOINT immutable_review");
    await assert.rejects(()=>client.query("UPDATE helixis_synthetic_review_events SET outcome='DEFERRED' WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT immutable_review");
    await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,permissions.slice(0,3)]);
    await setRuntime();
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:active,includeEvidence:true,includeAudit:true}))[0].reviewHistory,undefined);
    await setAdmin();
    await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,["clinical.patient_context.read"]]);
    await setRuntime();
    assert.deepEqual(await list(),[{...expected[0],canReadEvidence:false}]);
    assert.equal(await reviews.appendAuthorized(reviewInput),"DENIED");
    assert.equal((await subjects.readAuthorizedCases({...query,subjectRef:active,includeEvidence:true}))[0].publication,undefined);
    await setAdmin();
    await client.query("UPDATE helixis_organization_roles SET status='RETIRED' WHERE tenant_id=$1 AND role_id='clinician'",[tenant]);
    await setRuntime();assert.deepEqual(await list(),[]);
    await setAdmin();
    await client.query("UPDATE helixis_organization_roles SET status='ACTIVE' WHERE tenant_id=$1 AND role_id='clinician'",[tenant]);
    await client.query("UPDATE helixis_web_sessions SET revoked_at=now() WHERE session_ref=$1",[sessionRef]);
    await setRuntime();assert.deepEqual(await list(),[]);
    await setAdmin();
    await client.query("UPDATE helixis_web_sessions SET revoked_at=NULL,expires_at=$2 WHERE session_ref=$1",[sessionRef,past]);
    await setRuntime();assert.deepEqual(await list(),[]);
    await setAdmin();
    await client.query("UPDATE helixis_web_sessions SET expires_at=$2 WHERE session_ref=$1",[sessionRef,later]);
    await client.query("UPDATE helixis_organization_facilities SET status='SUSPENDED' WHERE tenant_id=$1 AND facility_id=$2",[tenant,facility]);
    await setRuntime();assert.deepEqual(await list(),[]);
    await setAdmin();
    await client.query("UPDATE helixis_organization_facilities SET status='ACTIVE' WHERE tenant_id=$1 AND facility_id=$2",[tenant,facility]);
    await client.query("DELETE FROM helixis_membership_facilities WHERE tenant_id=$1 AND membership_id=$2 AND facility_id=$3",[tenant,membership,facility]);
    await client.query("INSERT INTO helixis_membership_facilities VALUES($1,$2,$3)",[tenant,membership,facility]);
    await setRuntime();assert.deepEqual(await list(),[]);
  } finally {await client.query("ROLLBACK");await client.end();}
});
