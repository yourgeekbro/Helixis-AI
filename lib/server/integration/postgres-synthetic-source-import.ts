import type { AuthTransactionalDatabase } from "../auth/postgres-auth-repository";
import { syntheticCaseCode, syntheticSubjectRef } from "../clinical/synthetic-subject-access";
import { provisionSyntheticEvidence } from "../clinical/postgres-synthetic-evidence-provisioner";
import { validateSyntheticPublication } from "../clinical/synthetic-evidence-publication";
import { PostgresSourceReceiptImportEventRepository } from "../../domain/integration/postgres-source-receipt-import-event-repository";
import { sourceReceiptFingerprint, importEventFingerprint } from "../../domain/integration/source-receipt-fingerprints";
import type { NormalizedSourceReceipt, ImportEvent } from "../../domain/integration/source-receipts";
import { readSyntheticSourceArtifact, sha256, syntheticSourceContract as contract } from "./synthetic-source-artifact";

export interface SyntheticSourceImportRequest {
  tenantId:string;facilityId:string;subjectRef:string;registrationId:string;authorizationId:string;
  confirmation:"ISOLATED_SYNTHETIC_DATABASE";
}
export interface SyntheticSourceImportResult {
  status:"IMPORTED"|"ALREADY_IMPORTED";receiptId:string;importId:string;payloadDigest:string;
}
const scopeId=(v:unknown):v is string=>typeof v==="string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);

function receiptAndEvents(input:SyntheticSourceImportRequest,receivedAt:string,payloadDigest:string) {
  const key=sha256(JSON.stringify([input.tenantId,input.subjectRef])).slice(7);
  const receipt:NormalizedSourceReceipt={
    schemaVersion:"1.0",receiptId:"synthetic-receipt-"+key,importId:"synthetic-import-"+key,tenantId:input.tenantId,
    integrationRegistrationId:input.registrationId,connectionAuthorizationId:input.authorizationId,
    publisherRef:contract.publisherRef,integrationRef:contract.integrationRef,connectorVersion:contract.connectorVersion,
    artifactDigest:contract.artifactDigest,sourceSystemRef:"helixis-builtin-synthetic",sourceInstanceRef:"medication-fixture-v1",
    sourceRecordRef:"fabricated-medication-evidence-v1",sourceRecordVersion:"1",payloadDigest,
    payloadMediaType:contract.payloadMediaType,receivedAt,
    coverage:{retrievalMode:"FULL",completeness:"PARTIAL",limitationCodes:["SYNTHETIC_FIXTURE","PRIOR_FACILITY_UNAVAILABLE"]},
    idempotencyKey:"synthetic-source-"+key,receiptFingerprint:"",
  };
  receipt.receiptFingerprint=sourceReceiptFingerprint(receipt);
  const kinds:ImportEvent["eventType"][]=["RECEIPT_RECORDED","TRANSPORT_VALIDATION_PASSED","IMPORT_COMMITTED"];
  const events=kinds.map((eventType,i):ImportEvent=>{
    const event:ImportEvent={schemaVersion:"1.0",eventId:"synthetic-event-"+key+"-"+(i+1),tenantId:input.tenantId,
      importId:receipt.importId,receiptId:receipt.receiptId,sequence:i+1,eventType,occurredAt:receivedAt,
      idempotencyKey:"synthetic-event-"+key+"-"+(i+1),previousEventId:i===0?null:"synthetic-event-"+key+"-"+i,
      ...(i===1?{validationReportRef:"builtin-exact-artifact-v1:"+contract.artifactDigest}:{}),eventFingerprint:""};
    event.eventFingerprint=importEventFingerprint(event);return event;
  });
  return {receipt,events};
}

/** Trusted operator only, isolated synthetic DB, no HTTP route or network.
 * All storage and authorization locks are held in one real transaction. */
export async function importSyntheticSource(database:AuthTransactionalDatabase,input:SyntheticSourceImportRequest):Promise<SyntheticSourceImportResult> {
  if(input.confirmation!=="ISOLATED_SYNTHETIC_DATABASE"||!syntheticSubjectRef(input.subjectRef)||
    ![input.tenantId,input.facilityId,input.registrationId,input.authorizationId].every(scopeId)) throw Error("SYNTHETIC_IMPORT_SCOPE_INVALID");
  const {publication,payloadDigest}=readSyntheticSourceArtifact();
  return database.transaction(async tx=>{
    await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[input.tenantId]);
    // Same order and keys as P77 receipt adapter and DBM-004 lifecycle guards.
    for(const k of ["source-receipt:"+input.tenantId+":"+input.registrationId,
      input.tenantId+":"+input.registrationId,"institution-authorization-event:"+input.tenantId+":"+input.authorizationId]) {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[k]);
    }
    const subject=await tx.query<{status:string;case_code:string;facility_id:string}>(
      "SELECT status,case_code,facility_id FROM public.helixis_synthetic_clinical_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE",
      [input.tenantId,input.subjectRef]);
    if(subject.rows[0]?.status!=="ACTIVE"||subject.rows[0].case_code!==syntheticCaseCode||subject.rows[0].facility_id!==input.facilityId) throw Error("SYNTHETIC_SUBJECT_DENIED");
    const gate=await tx.query<{received_at:Date|string}>(`
      SELECT statement_timestamp() AS received_at FROM public.helixis_integration_registrations r
      JOIN public.helixis_institution_connection_authorizations a ON a.tenant_id=r.tenant_id AND a.registration_id=r.registration_id
      JOIN public.helixis_organizations o ON o.tenant_id=r.tenant_id
      JOIN public.helixis_organization_facilities f ON f.tenant_id=r.tenant_id AND f.facility_id=$4
      JOIN LATERAL(SELECT to_state FROM public.helixis_integration_lifecycle_events e
        WHERE e.tenant_id=r.tenant_id AND e.registration_id=r.registration_id ORDER BY state_version DESC LIMIT 1) re ON true
      JOIN LATERAL(SELECT to_status FROM public.helixis_institution_connection_authorization_events e
        WHERE e.tenant_id=a.tenant_id AND e.authorization_id=a.authorization_id ORDER BY state_version DESC LIMIT 1) ae ON true
      JOIN public.helixis_institution_connection_authorization_capabilities cp ON cp.tenant_id=a.tenant_id AND cp.authorization_id=a.authorization_id
      WHERE r.tenant_id=$1 AND r.registration_id=$2 AND a.authorization_id=$3
        AND r.environment='SANDBOX' AND r.organization_ref=r.tenant_id AND a.organization_ref=r.organization_ref
        AND r.facility_refs=ARRAY[$4::text] AND a.facility_refs=r.facility_refs
        AND o.status='ACTIVE' AND f.status='ACTIVE' AND re.to_state='ACTIVE' AND ae.to_status='AUTHORIZED'
        AND r.publisher_ref=$5 AND r.integration_ref=$6 AND r.connector_version=$7
        AND a.publisher_ref=r.publisher_ref AND a.integration_ref=r.integration_ref AND a.connector_version=r.connector_version
        AND a.artifact_digest=$8 AND a.effective_at<=statement_timestamp() AND a.expires_at>statement_timestamp()
        AND a.credential_provider='INSTITUTION_MANAGED' AND a.credential_reference=$9 AND a.credential_version_ref=$10
        AND cp.capability_id=$11 AND cp.scopes=ARRAY[$12::text] AND cp.resource_types=ARRAY[$13::text]
        AND cp.auth_methods=ARRAY['INSTITUTION_MANAGED']
        AND (SELECT count(*) FROM public.helixis_institution_connection_authorization_capabilities x
             WHERE x.tenant_id=a.tenant_id AND x.authorization_id=a.authorization_id)=1`,
      [input.tenantId,input.registrationId,input.authorizationId,input.facilityId,contract.publisherRef,contract.integrationRef,
       contract.connectorVersion,contract.artifactDigest,contract.credentialReference,contract.credentialVersion,contract.capabilityId,contract.scope,contract.resourceType]);
    if(gate.rows.length!==1) throw Error("SYNTHETIC_CONNECTION_DENIED");
    const clock=gate.rows[0].received_at;
    const now=(clock instanceof Date?clock:new Date(clock)).toISOString();
    const pinned={query:tx.query.bind(tx),transaction:<T>(work:(transaction:typeof tx)=>Promise<T>)=>work(tx)};
    const repo=new PostgresSourceReceiptImportEventRepository(pinned);
    const {receipt,events}=receiptAndEvents(input,now,payloadDigest);
    const linked=await tx.query<{receipt_id:string;import_id:string;event_id:string;payload_digest:string}>(
      "SELECT receipt_id,import_id,event_id,payload_digest FROM public.helixis_synthetic_import_publications WHERE tenant_id=$1 AND subject_ref=$2",
      [input.tenantId,input.subjectRef]);
    const current=await tx.query<{snapshot:unknown}>(
      "SELECT snapshot FROM public.helixis_synthetic_evidence_publications WHERE tenant_id=$1 AND subject_ref=$2",[input.tenantId,input.subjectRef]);
    if(linked.rows.length) {
      if(current.rows.length!==1) throw Error("SYNTHETIC_IMPORT_INTEGRITY");
      validateSyntheticPublication(current.rows[0].snapshot);
      const link=linked.rows[0];
      const existing=await repo.getReceipt(input.tenantId,receipt.receiptId);
      if(!existing||link.receipt_id!==receipt.receiptId||link.import_id!==receipt.importId||
        link.event_id!==events[2].eventId||link.payload_digest!==payloadDigest) throw Error("SYNTHETIC_IMPORT_INTEGRITY");
      const prior=receiptAndEvents(input,existing.receivedAt,payloadDigest);
      const persisted=await repo.listEvents(input.tenantId,receipt.importId);
      if(sourceReceiptFingerprint(existing)!==prior.receipt.receiptFingerprint||existing.receiptFingerprint!==prior.receipt.receiptFingerprint||
        persisted.length!==3||persisted.some((event,i)=>event.eventFingerprint!==prior.events[i].eventFingerprint||
          importEventFingerprint(event)!==prior.events[i].eventFingerprint)) throw Error("SYNTHETIC_IMPORT_INTEGRITY");
      return {status:"ALREADY_IMPORTED",receiptId:receipt.receiptId,importId:receipt.importId,payloadDigest};
    }
    // An earlier direct fixture publication cannot be retroactively labeled imported.
    if(current.rows.length||await repo.getReceipt(input.tenantId,receipt.receiptId)) throw Error("SYNTHETIC_IMPORT_PREEXISTING_DATA");
    if(await repo.appendReceipt(receipt)!=="APPENDED") throw Error("SYNTHETIC_IMPORT_RECEIPT_CONFLICT");
    for(const event of events.slice(0,2)) if(await repo.appendEvent(event,event.sequence-1)!=="APPENDED") throw Error("SYNTHETIC_IMPORT_EVENT_CONFLICT");
    if(await provisionSyntheticEvidence(pinned,{tenantId:input.tenantId,subjectRef:input.subjectRef,confirmation:"SYNTHETIC_ONLY"},publication)!=="PUBLISHED") throw Error("SYNTHETIC_IMPORT_PUBLICATION_CONFLICT");
    if(await repo.appendEvent(events[2],2)!=="APPENDED") throw Error("SYNTHETIC_IMPORT_EVENT_CONFLICT");
    await tx.query("INSERT INTO public.helixis_synthetic_import_publications(tenant_id,subject_ref,receipt_id,import_id,event_id,payload_digest) VALUES($1,$2,$3,$4,$5,$6)",
      [input.tenantId,input.subjectRef,receipt.receiptId,receipt.importId,events[2].eventId,payloadDigest]);
    return {status:"IMPORTED",receiptId:receipt.receiptId,importId:receipt.importId,payloadDigest};
  });
}
