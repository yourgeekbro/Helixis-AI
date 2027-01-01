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
const {importSyntheticSource}=require("../.test-dist/lib/server/integration/postgres-synthetic-source-import.js");
const {syntheticSourceContract:contract}=require("../.test-dist/lib/server/integration/synthetic-source-artifact.js");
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
    for(const file of ["0001_review_decisions.sql","0002_clinical_evidence.sql","0003_claim_proofs.sql","0008_oidc_sessions.sql","0009_tenant_authorization.sql","0037_synthetic_clinical_subject_access.sql","0038_synthetic_evidence_publications.sql","0039_synthetic_review_events.sql","0024_durable_integration_onboarding_registry.sql","0025_institutional_connection_authorization_persistence.sql","0026_durable_source_receipts_import_events.sql","0029_enforce_source_receipt_authorization_binding.sql","0040_synthetic_import_publications.sql","0041_synthetic_catalogue_provisioning.sql","0042_synthetic_catalogue_reviews.sql"])
      await client.query(fs.readFileSync("db/migrations/"+file,"utf8"));
    await client.query("CREATE ROLE "+role+" NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO "+role);
    await client.query("GRANT SELECT ON helixis_web_sessions,helixis_organizations,helixis_organization_facilities,helixis_organization_memberships,helixis_organization_roles,helixis_membership_roles,helixis_membership_facilities,helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants,helixis_synthetic_evidence_publications,helixis_synthetic_import_publications,helixis_synthetic_catalogue_publications TO "+role);
    await client.query("GRANT SELECT, INSERT ON helixis_synthetic_review_events,helixis_synthetic_catalogue_review_events TO "+role);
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
    // V2: isolated operator publishes all 30 cases, then explicitly assigns
    // them in a separate facility. No web access to raw records or writes.
    await setAdmin();
    const catalogueFacility="catalogue-facility", catalogueOperator=role+"_catalogue";
    await client.query("INSERT INTO helixis_organization_facilities(tenant_id,facility_id,name,status,time_zone,created_at,updated_at) VALUES($1,$2,'Catalogue','ACTIVE','UTC',$3,$3)",[tenant,catalogueFacility,now]);
    await client.query("INSERT INTO helixis_membership_facilities VALUES($1,$2,$3)",[tenant,membership,catalogueFacility]);
    await client.query("CREATE ROLE "+catalogueOperator+" NOLOGIN NOSUPERUSER NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO "+catalogueOperator);
    await client.query("GRANT SELECT ON helixis_organizations,helixis_organization_facilities,helixis_organization_memberships,helixis_membership_roles,helixis_organization_roles,helixis_membership_facilities TO "+catalogueOperator);
    await client.query("GRANT SELECT,INSERT,UPDATE ON helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants TO "+catalogueOperator);
    await client.query("GRANT SELECT,INSERT ON helixis_evidence_sources,helixis_medication_assertions,helixis_evidence_coverage,helixis_claim_proofs,helixis_claim_proof_assertions,helixis_synthetic_catalogue_publications,helixis_synthetic_catalogue_proof_links,helixis_synthetic_catalogue_grant_events TO "+catalogueOperator);
    const catalogueDb={query:tx.query,transaction:async work=>{
      await client.query("SAVEPOINT catalogue_atomic");
      try{
        await client.query("SET LOCAL ROLE "+catalogueOperator);
        const value=await work(tx);
        await client.query("RESET ROLE");
        await client.query("RELEASE SAVEPOINT catalogue_atomic");
        return value;
      }catch(e){
        await client.query("ROLLBACK TO SAVEPOINT catalogue_atomic");
        await client.query("RESET ROLE");
        await client.query("RELEASE SAVEPOINT catalogue_atomic");
        throw e;
      }
    }};
    const {provisionSyntheticCatalogueCase,assignSyntheticCatalogueCase,revokeSyntheticCatalogueCase}=require("../.test-dist/lib/server/clinical/postgres-synthetic-catalogue-provisioner.js");
    const {createSyntheticCaseCatalogue,syntheticCatalogueVersion}=require("../.test-dist/lib/domain/clinical/fixtures/synthetic-case-catalogue.js");
    const fixtures=createSyntheticCaseCatalogue();
    const scopes=fixtures.map(c=>({tenantId:tenant,facilityId:catalogueFacility,subjectRef:ref(),
      caseCode:syntheticCatalogueVersion+":"+c.id,operatorRef:"synthetic-operator",confirmation:"ISOLATED_SYNTHETIC_DATABASE"}));
    for(const scope of scopes) assert.equal(await provisionSyntheticCatalogueCase(catalogueDb,scope),"PUBLISHED");
    assert.equal(await provisionSyntheticCatalogueCase(catalogueDb,scopes[27]),"ALREADY_PUBLISHED");
    await assert.rejects(()=>provisionSyntheticCatalogueCase(catalogueDb,{...scopes[0],caseCode:scopes[1].caseCode}),/exact synthetic catalogue case/);
    const rollbackScope={...scopes[0],subjectRef:ref()};
    const failure={...catalogueDb,transaction:work=>catalogueDb.transaction(t=>work({query:(sql,params)=>{
      if(sql.startsWith("INSERT INTO public.helixis_synthetic_catalogue_proof_links"))throw Error("injected catalogue failure");
      return t.query(sql,params);
    }}))};
    await assert.rejects(()=>provisionSyntheticCatalogueCase(failure,rollbackScope),/injected catalogue failure/);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_synthetic_clinical_subjects WHERE subject_ref=$1",[rollbackScope.subjectRef])).rows[0].n,0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_claim_proofs WHERE subject_ref=$1",[rollbackScope.subjectRef])).rows[0].n,0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_synthetic_catalogue_publications")).rows[0].n,30);
    await client.query("SAVEPOINT catalogue_case_binding");
    await assert.rejects(()=>client.query("UPDATE helixis_synthetic_clinical_subjects SET case_code=$1 WHERE tenant_id=$2 AND subject_ref=$3",
      [scopes[1].caseCode,tenant,scopes[0].subjectRef]),e=>e.code==="23503");
    await client.query("ROLLBACK TO SAVEPOINT catalogue_case_binding");
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_synthetic_catalogue_proof_links")).rows[0].n,fixtures.reduce((n,c)=>n+c.expectations.length,0));
    await setRuntime();
    assert.deepEqual(await subjects.readAuthorizedCases({...query,facilityId:catalogueFacility}),[]);
    await setAdmin();
    await assert.rejects(()=>assignSyntheticCatalogueCase(catalogueDb,{...scopes[0],membershipId:otherMember,expiresAt:later.toISOString()}),/Assignment denied/);
    await assert.rejects(()=>assignSyntheticCatalogueCase(catalogueDb,{...scopes[0],membershipId:membership,expiresAt:past.toISOString()}),/Assignment denied/);
    for(const scope of scopes) assert.equal(await assignSyntheticCatalogueCase(catalogueDb,{...scope,membershipId:membership,expiresAt:later.toISOString()}),"ASSIGNED");
    await assert.rejects(()=>assignSyntheticCatalogueCase(catalogueDb,{...scopes[0],membershipId:membership,expiresAt:later.toISOString()}),/already exists/);
    await client.query("SET LOCAL ROLE "+role);
    await client.query("SELECT set_config('helixis.tenant_id',$1,true)",[otherTenant]);
    assert.equal((await client.query("SELECT * FROM helixis_synthetic_catalogue_publications")).rowCount,0);
    const catalogueList=await subjects.readAuthorizedCases({...query,facilityId:catalogueFacility,listEvidence:true});
    assert.equal(catalogueList.length,30);
    assert(catalogueList.every(item=>item.progress==="Published" && !item.cataloguePublication && !item.publication));
    const selectedV2=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:catalogueFacility,subjectRef:scopes[27].subjectRef},{memberships:repo,roles:repo,subjects});
    assert.equal(selectedV2.ok,true);assert.equal(selectedV2.evidenceState,"PUBLISHED");
    assert.deepEqual(selectedV2.proofs.map(item=>item.proof.status),["CONFLICTED","PROVEN"]);
    assert.equal(selectedV2.reviewAllowed,false);assert.equal(selectedV2.cases[0].cataloguePublication,undefined);
    assert.deepEqual(await subjects.readAuthorizedCases({...query,facilityId:facility,subjectRef:scopes[27].subjectRef,includeEvidence:true}),[]);
    assert.equal((await subjects.readAuthorizedCases({...query,facilityId:catalogueFacility,subjectRef:scopes[27].subjectRef}))[0].cataloguePublication,undefined);
    for(const table of ["helixis_synthetic_catalogue_grant_events","helixis_synthetic_catalogue_proof_links"])
      assert.equal((await client.query("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,table])).rows[0].allowed,false);
    for(const privilege of ["INSERT","UPDATE","DELETE","TRUNCATE"])
      assert.equal((await client.query("SELECT has_table_privilege($1,'helixis_synthetic_catalogue_publications',$2) AS allowed",[role,privilege])).rows[0].allowed,false);
    await setAdmin();
    const {PostgresSyntheticCatalogueReviewRepository}=require("../.test-dist/lib/server/clinical/postgres-synthetic-catalogue-review.js");
    const {submitCatalogueReview}=require("../.test-dist/lib/server/clinical/synthetic-catalogue-review.js");
    const catalogueReviews=new PostgresSyntheticCatalogueReviewRepository(db);
    const reviewDepsV2={memberships:repo,roles:repo,reviews:catalogueReviews};
    const bodyV2={facilityId:catalogueFacility,subjectRef:scopes[27].subjectRef,proofId:"CAT-28-g1-claim-proof-v2",
      requestId:randomUUID(),supersedesRequestId:null,outcome:"ACKNOWLEDGED",rationaleCode:"REVIEW_COMPLETED",correctionAssertionId:null,proposedStatus:null};
    await client.query("INSERT INTO helixis_membership_facilities VALUES($1,$2,$3)",[tenant,otherMember,catalogueFacility]);
    await assignSyntheticCatalogueCase(catalogueDb,{...scopes[27],membershipId:otherMember,expiresAt:later.toISOString()});
    const v2Perms=["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review","clinical.audit.read"];
    await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,v2Perms]);
    const secondCookie=randomBytes(32).toString("base64url"),secondSessionRef=randomUUID();
    await client.query("INSERT INTO helixis_web_sessions(session_ref,session_token_digest,issuer,subject,display_name,authenticated_at,token_expires_at,issued_at,expires_at,last_authenticated_at,mfa_authenticated_at,mfa_method) VALUES($1,$2,$3,$4,'Second synthetic reviewer',$5,$6,$5,$6,$5,now(),'PASSKEY')",
      [secondSessionRef,createHash("sha256").update(secondCookie).digest("hex"),issuer,otherSubject,earlier,later]);
    const secondSession={...session,sessionRef:secondSessionRef,principal:{...session.principal,subject:otherSubject,displayName:"Second synthetic reviewer"},mfaAuthenticatedAt:now.toISOString(),mfaMethod:"PASSKEY"};
    await setRuntime();
    assert.equal(await submitCatalogueReview(session,cookie,tenant,bodyV2,reviewDepsV2),"STEP_UP_REQUIRED");
    await setAdmin();
    await client.query("UPDATE helixis_web_sessions SET mfa_authenticated_at=now(),mfa_method='PASSKEY' WHERE session_ref=$1",[sessionRef]);
    const mfaV2={...session,mfaAuthenticatedAt:now.toISOString(),mfaMethod:"PASSKEY"};
    await setRuntime();
    const v2Submit=(body)=>submitCatalogueReview(mfaV2,cookie,tenant,body,reviewDepsV2);
    assert.equal(await v2Submit(bodyV2),"CREATED");assert.equal(await v2Submit(bodyV2),"REPLAYED");
    assert.equal(await v2Submit({...bodyV2,requestId:randomUUID()}),"CONFLICT");
    assert.equal(await v2Submit({...bodyV2,proofId:"CAT-29-g1-claim-proof-v2",requestId:randomUUID()}),"DENIED");
    const proposed={...bodyV2,requestId:randomUUID(),supersedesRequestId:bodyV2.requestId,outcome:"CORRECTION_PROPOSED",
      rationaleCode:"SOURCE_ASSERTION_DISPUTED",correctionAssertionId:"CAT-28-g1-a1",proposedStatus:"STOPPED"};
    assert.equal(await v2Submit({...proposed,correctionAssertionId:"CAT-28-g2-a1"}),"DENIED");
    assert.equal(await v2Submit({...proposed,proposedStatus:"ACTIVE"}),"DENIED");
    assert.equal(await v2Submit(proposed),"CREATED");
    assert.equal(await v2Submit(bodyV2),"REPLAYED");
    assert.equal(await v2Submit({...bodyV2,requestId:randomUUID(),supersedesRequestId:bodyV2.requestId}),"CONFLICT");
    assert.equal(await submitCatalogueReview(secondSession,secondCookie,tenant,{...bodyV2,requestId:randomUUID(),outcome:"ESCALATED",rationaleCode:"CONFLICTING_SOURCES"},reviewDepsV2),"CREATED");
    const reviewedV2=await resolveSyntheticClinicalWorkspace(mfaV2,cookie,{tenantId:tenant,facilityId:catalogueFacility,subjectRef:scopes[27].subjectRef},{memberships:repo,roles:repo,subjects});
    assert.equal(reviewedV2.ok,true);assert.equal(reviewedV2.catalogueReviewAllowed,true);
    assert.equal(reviewedV2.catalogueMyReviews.length,1);assert.equal(reviewedV2.catalogueMyReviews[0].requestId,proposed.requestId);
    assert.equal(reviewedV2.catalogueReviewHistory.length,3);
    assert.deepEqual(reviewedV2.catalogueReviewSummary,[{proofId:bodyV2.proofId,reviewerCount:2,disagreement:true,escalated:true,correctionProposed:true}]);
    assert.equal(reviewedV2.proofs[0].proof.status,"CONFLICTED");
    assert.equal(reviewedV2.cases[0].catalogueMyReviews,undefined);
    assert.equal((await subjects.readAuthorizedCases({...query,facilityId:catalogueFacility,subjectRef:scopes[27].subjectRef,includeEvidence:true,includeAudit:false}))[0].catalogueReviewHistory,undefined);
    await setAdmin();
    await client.query("SAVEPOINT immutable_catalogue_review");
    await assert.rejects(()=>client.query("UPDATE helixis_synthetic_catalogue_review_events SET outcome='DEFERRED' WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT immutable_catalogue_review");
    await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,["clinical.patient_context.read","clinical.evidence.read"]]);
    await client.query("UPDATE helixis_web_sessions SET mfa_authenticated_at=NULL,mfa_method=NULL WHERE session_ref=$1",[sessionRef]);
    assert.equal(await revokeSyntheticCatalogueCase(catalogueDb,{...scopes[27],membershipId:membership}),"REVOKED");
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_synthetic_catalogue_grant_events")).rows[0].n,32);
    await client.query("SAVEPOINT catalogue_immutable");
    await assert.rejects(()=>client.query("DELETE FROM helixis_synthetic_catalogue_grant_events WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT catalogue_immutable");
    await setRuntime();
    assert.deepEqual(await subjects.readAuthorizedCases({...query,facilityId:catalogueFacility,subjectRef:scopes[27].subjectRef,includeEvidence:true}),[]);
    await setAdmin();
    // Import through the real P73/P74/P77 tables into the separately granted other-facility case.
    await setAdmin();
    const registrationId="synthetic-local-registration",authorizationId="synthetic-local-authorization";
    await client.query("INSERT INTO helixis_integration_registrations VALUES($1,$2,$1,ARRAY[$3::text],$4,$5,$6,'SANDBOX',$7)",
      [tenant,registrationId,otherFacility,contract.publisherRef,contract.integrationRef,contract.connectorVersion,earlier]);
    await client.query("INSERT INTO helixis_integration_lifecycle_events VALUES($1,$2,'registered','REGISTERED',NULL,'REGISTERED',1,'synthetic-operator','register','fixture',$3,$4),($1,$2,'activated','ACTIVATE','REGISTERED','ACTIVE',2,'synthetic-operator','activate','fixture',$3,$4)",
      [tenant,registrationId,"a".repeat(64),earlier]);
    await client.query("INSERT INTO helixis_institution_connection_authorizations VALUES($1,$2,$3,$1,ARRAY[$4::text],$5,$6,$7,$8,'INSTITUTION_MANAGED',$9,$10,$11,$12,'synthetic-test-only','fixture','synthetic-operator',$11)",
      [tenant,authorizationId,registrationId,otherFacility,contract.publisherRef,contract.integrationRef,contract.connectorVersion,contract.artifactDigest,contract.credentialReference,contract.credentialVersion,earlier,later]);
    await client.query("INSERT INTO helixis_institution_connection_authorization_capabilities VALUES($1,$2,$3,ARRAY[$4::text],ARRAY[$5::text],ARRAY['INSTITUTION_MANAGED'])",
      [tenant,authorizationId,contract.capabilityId,contract.scope,contract.resourceType]);
    await client.query("INSERT INTO helixis_institution_connection_authorization_events VALUES($1,$2,'authorized','AUTHORIZED',NULL,'AUTHORIZED',1,'synthetic-operator','authorize','fixture',$3,$4)",
      [tenant,authorizationId,"a".repeat(64),earlier]);
    const operator=role+"_operator";
    await client.query("CREATE ROLE "+operator+" NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION NOBYPASSRLS");
    await client.query("GRANT USAGE ON SCHEMA public TO "+operator);
    await client.query("GRANT SELECT,UPDATE ON helixis_synthetic_clinical_subjects TO "+operator);
    await client.query("GRANT SELECT ON helixis_organizations,helixis_organization_facilities,helixis_integration_registrations,helixis_integration_lifecycle_events,helixis_institution_connection_authorizations,helixis_institution_connection_authorization_capabilities,helixis_institution_connection_authorization_events TO "+operator);
    await client.query("GRANT SELECT,INSERT ON helixis_evidence_sources,helixis_medication_assertions,helixis_evidence_coverage,helixis_claim_proofs,helixis_claim_proof_assertions,helixis_synthetic_evidence_publications,helixis_source_receipts,helixis_import_events,helixis_synthetic_import_publications TO "+operator);
    const manual=ref(),rollbackCase=ref();
    await makeCase(tenant,otherFacility,manual);await makeCase(tenant,otherFacility,rollbackCase);
    await provisionSyntheticEvidence(db,{tenantId:tenant,subjectRef:manual,confirmation:"SYNTHETIC_ONLY"});
    // Savepoint adapter provides rollback within the enclosing test transaction.
    const atomicDb={query:tx.query,transaction:async work=>{await client.query("SAVEPOINT import_atomic");try{
      const result=await work(tx);await client.query("RELEASE SAVEPOINT import_atomic");return result;
    }catch(e){await client.query("ROLLBACK TO SAVEPOINT import_atomic");await client.query("RELEASE SAVEPOINT import_atomic");throw e;}}};
    const importInput={tenantId:tenant,facilityId:otherFacility,subjectRef:elsewhere,registrationId,authorizationId,confirmation:"ISOLATED_SYNTHETIC_DATABASE"};
    await client.query("SET LOCAL ROLE "+operator);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,confirmation:"PRODUCTION"}),/SCOPE_INVALID/);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,subjectRef:active}),/SUBJECT_DENIED/);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,authorizationId:"unknown"}),/CONNECTION_DENIED/);
    await assert.rejects(()=>importSyntheticSource(atomicDb,{...importInput,subjectRef:manual}),/PREEXISTING_DATA/);
    const failingDb={...atomicDb,transaction:work=>atomicDb.transaction(t=>work({query:(sql,params)=>{
      if(sql.startsWith("INSERT INTO public.helixis_synthetic_import_publications")) throw Error("injected link failure");
      return t.query(sql,params);
    }}))};
    await assert.rejects(()=>importSyntheticSource(failingDb,{...importInput,subjectRef:rollbackCase}),/injected link failure/);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_source_receipts")).rows[0].n,0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_synthetic_evidence_publications WHERE subject_ref=$1",[rollbackCase])).rows[0].n,0);
    const imported=await importSyntheticSource(atomicDb,importInput);
    assert.equal(imported.status,"IMPORTED");
    assert.deepEqual(await importSyntheticSource(atomicDb,importInput),{...imported,status:"ALREADY_IMPORTED"});
    assert.equal((await client.query("SELECT count(*)::int AS n FROM helixis_source_receipts")).rows[0].n,1);
    assert.deepEqual((await client.query("SELECT event_type FROM helixis_import_events ORDER BY sequence")).rows.map(r=>r.event_type),["RECEIPT_RECORDED","TRANSPORT_VALIDATION_PASSED","IMPORT_COMMITTED"]);
    await setAdmin();
    await client.query("SAVEPOINT immutable_import");
    await assert.rejects(()=>client.query("DELETE FROM helixis_synthetic_import_publications WHERE tenant_id=$1",[tenant]),/append-only/);
    await client.query("ROLLBACK TO SAVEPOINT immutable_import");
    for(const table of ["helixis_source_receipts","helixis_import_events","helixis_integration_registrations","helixis_institution_connection_authorizations"]) {
      assert.equal((await client.query("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,table])).rows[0].allowed,false);
    }
    await setRuntime();
    const importedCase=await resolveSyntheticClinicalWorkspace(session,cookie,{tenantId:tenant,facilityId:otherFacility,subjectRef:elsewhere},{memberships:repo,roles:repo,subjects});
    assert.equal(importedCase.ok,true);assert.equal(importedCase.proof.status,"CONFLICTED");
    assert.deepEqual(importedCase.importProvenance,{receiptId:imported.receiptId,importId:imported.importId,payloadDigest:imported.payloadDigest});
    assert.equal(importedCase.cases[0].importProvenance,undefined);
    assert.equal((await subjects.readAuthorizedCases({...query,facilityId:otherFacility,subjectRef:elsewhere,includeEvidence:false}))[0].importProvenance,undefined);
    await setAdmin();
    const {sandboxConsole}=require("../.test-dist/lib/server/integration/sandbox-console.js");
    const consoleRole=role+"_console";
    const setup=fs.readFileSync("db/staging/sandbox-console.sql","utf8");
    await client.query(setup.replaceAll("helixis_console",consoleRole));
    const denied=await client.query(`
      SELECT has_any_column_privilege($1,'helixis_synthetic_clinical_subjects','SELECT') AS subjects,
             has_any_column_privilege($1,'helixis_medication_assertions','SELECT') AS medications,
             has_column_privilege($1,'helixis_organization_memberships','invited_by_subject','SELECT') AS invitations,
             has_any_column_privilege($1,'helixis_integration_lifecycle_events','UPDATE') AS edits,
             has_table_privilege($1,'helixis_integration_lifecycle_events','DELETE') AS deletes
    `,[consoleRole]);
    assert.deepEqual(denied.rows[0],{subjects:false,medications:false,invitations:false,edits:false,deletes:false});
    // Mirror separate auth and console pools inside the rollback-only fixture.
    const consoleDb={transaction:work=>atomicDb.transaction(async connection=>{
      await client.query("SET LOCAL ROLE "+consoleRole);
      const result=await work(connection);
      await setRuntime();
      return result;
    })};
    const rights=["integration.registry.read","integration.sync.read","integration.audit.read","integration.registry.manage"];
    async function asConsole(perms){
      await setAdmin();
      await client.query("UPDATE helixis_organization_roles SET permissions=$2 WHERE tenant_id=$1 AND role_id='clinician'",[tenant,perms]);
      await setRuntime();
    }
    const runConsole=(cmd,f=otherFacility,token=cookie)=>sandboxConsole(session,token,tenant,f,{memberships:repo,roles:repo,database:consoleDb},cmd);
    const pause={action:"SUSPEND",registrationId,version:2,requestId:randomUUID()};
    await asConsole(["clinical.patient_context.read"]);
    assert.equal((await runConsole()).status,"DENIED");
    await asConsole(rights.slice(0,1));
    assert.equal((await runConsole()).rows[0].activity,null);
    assert.equal((await runConsole(pause)).status,"DENIED");
    await asConsole(rights.slice(0,2));
    assert.equal((await runConsole()).rows[0].activity[0].receipt,"");
    await asConsole(rights);
    assert.equal((await runConsole(undefined,facility)).rows.length,0);
    assert.equal((await runConsole(undefined,otherFacility,"B".repeat(43))).rows.length,0);
    const snapshot=await runConsole();
    assert.equal(snapshot.rows[0].activity[0].receipt,imported.receiptId);
    assert.equal(snapshot.rows[0].activity[0].event,"IMPORT_COMMITTED");
    assert.equal((await runConsole(pause,facility)).status,"DENIED");
    assert.equal((await runConsole(pause)).status,"UPDATED");
    assert.equal((await runConsole(pause)).status,"UPDATED");
    assert.equal((await runConsole({...pause,requestId:randomUUID()})).status,"CONFLICT");
    assert.equal((await runConsole()).rows[0].state,"SUSPENDED");
    await client.query("SET LOCAL ROLE "+operator);
    await assert.rejects(()=>importSyntheticSource(atomicDb,importInput),/CONNECTION_DENIED/);
    await asConsole(rights);
    const resume={...pause,action:"RESUME",version:3,requestId:randomUUID()};
    assert.equal((await runConsole(resume)).status,"UPDATED");
    assert.equal((await runConsole()).rows[0].state,"ACTIVE");
    await setAdmin();
    await client.query("INSERT INTO helixis_institution_connection_authorization_events VALUES($1,$2,'revoked','REVOKED','AUTHORIZED','REVOKED',2,'synthetic-operator','revoke','fixture',$3,$4)",
      [tenant,authorizationId,"b".repeat(64),now]);
    await client.query("SET LOCAL ROLE "+operator);
    await assert.rejects(()=>importSyntheticSource(atomicDb,importInput),/CONNECTION_DENIED/);
    await setRuntime();
    await asConsole(rights);
    assert.equal((await runConsole()).rows[0].authorized,false);
    assert.equal((await runConsole({...pause,version:4,requestId:randomUUID()})).status,"UPDATED");
    assert.equal((await runConsole({...resume,version:5,requestId:randomUUID()})).status,"CONFLICT");
    await asConsole(["clinical.patient_context.read","clinical.evidence.read"]);
    await setRuntime();
    const encounterQuery={...query,subjectRef:active,includeEvidence:true,requireEncounter:true};
    assert.deepEqual(await subjects.readAuthorizedCases(encounterQuery),[]);
    const reviewBody={facilityId:facility,subjectRef:active,requestId:randomUUID(),outcome:"ACKNOWLEDGED",rationaleCode:"CONFLICTING_SOURCES"};
    const reviewInput={...query,...reviewBody};
    const reviewDeps={memberships:repo,roles:repo,reviews};
    assert.equal(await reviews.appendAuthorized(reviewInput),"DENIED");
    await setAdmin();
    const permissions=["clinical.patient_context.read","clinical.evidence.read","clinical.evidence.review","clinical.audit.read","clinical.encounter.prepare"];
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
    const prepare=(facilityId,subjectRef)=>resolveSyntheticClinicalWorkspace(mfaSession,cookie,
      {tenantId:tenant,facilityId,subjectRef,purpose:"ENCOUNTER"},{memberships:repo,roles:repo,subjects});
    const brief=await prepare(facility,active);
    assert.equal(brief.encounter.conflicts.length,1);
    assert.equal(brief.alreadyReviewed,true);
    assert.equal(brief.reviewHistory.length,1);
    assert.equal(brief.importProvenance,null);
    const sourceBrief=await prepare(otherFacility,elsewhere);
    assert.equal(sourceBrief.importProvenance.receiptId,imported.receiptId);
    assert.equal(sourceBrief.encounter.claimSupported,false);
    assert.deepEqual(await prepare(facility,elsewhere),{ok:false,reason:"DENIED"});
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
    assert.deepEqual(await subjects.readAuthorizedCases(encounterQuery),[]);
    assert.deepEqual(await prepare(facility,active),{ok:false,reason:"DENIED"});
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
