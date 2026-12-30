import { createHash } from "node:crypto";
import { ImportEvent, ImportLifecycleSnapshot, NormalizedSourceReceipt, SourceReceiptRepository,
 ImportEventRepository, validateSourceReceipt, validateImportEventTransition } from "./source-receipts";
export interface SourceImportQueryResult { rows:Array<Record<string,unknown>>; }
export interface SourceImportTransaction { query(sql:string,parameters?:unknown[]):Promise<SourceImportQueryResult>; }
export interface SourceImportTransactionalDatabase { transaction<T>(work:(tx:SourceImportTransaction)=>Promise<T>):Promise<T>; }
const nonBlank=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
const canonical=(v:unknown):string=>{
 if(v===undefined)return "null";
 if(v===null||typeof v!=="object")return JSON.stringify(v)??"null";
 if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";
 return "{"+Object.keys(v as object).sort().map(k=>JSON.stringify(k)+":"+canonical((v as Record<string,unknown>)[k])).join(",")+"}";
};
const hash=(v:unknown)=>createHash("sha256").update(canonical(v),"utf8").digest("hex");
const withoutFingerprint=(v:Record<string,unknown>,key:string)=>{const copy={...v};delete copy[key];return copy;};
function required(v:unknown,max:number,code:string):asserts v is string {
 if(!nonBlank(v)||v.length>max) throw new Error("SOURCE_IMPORT_"+code);
}
const time=(v:string)=>{const n=Date.parse(v);if(!Number.isFinite(n)||new Date(n).toISOString()!==v)throw new Error("SOURCE_IMPORT_TIMESTAMP_INVALID");return v;};
const dbTime=(v:unknown)=>time(v instanceof Date?v.toISOString():String(v));
const mapReceipt=(r:Record<string,unknown>):NormalizedSourceReceipt=>({
 schemaVersion:"1.0",receiptId:String(r.receipt_id),importId:String(r.import_id),tenantId:String(r.tenant_id),
 integrationRegistrationId:String(r.integration_registration_id),connectionAuthorizationId:String(r.connection_authorization_id),
 publisherRef:String(r.publisher_ref),integrationRef:String(r.integration_ref),connectorVersion:String(r.connector_version),
 artifactDigest:String(r.artifact_digest),sourceSystemRef:String(r.source_system_ref),sourceInstanceRef:String(r.source_instance_ref),
 sourceRecordRef:String(r.source_record_ref),sourceRecordVersion:String(r.source_record_version),payloadDigest:String(r.payload_digest),
 payloadMediaType:String(r.payload_media_type),receivedAt:dbTime(r.received_at),
 ...(r.source_created_at?{sourceCreatedAt:dbTime(r.source_created_at)}:{}),...(r.source_updated_at?{sourceUpdatedAt:dbTime(r.source_updated_at)}:{}),
 coverage:r.coverage as NormalizedSourceReceipt["coverage"],idempotencyKey:String(r.idempotency_key),receiptFingerprint:String(r.receipt_fingerprint),
});
const mapEvent=(r:Record<string,unknown>):ImportEvent=>({
 schemaVersion:"1.0",eventId:String(r.event_id),tenantId:String(r.tenant_id),importId:String(r.import_id),receiptId:String(r.receipt_id),
 sequence:Number(r.sequence),eventType:String(r.event_type) as ImportEvent["eventType"],occurredAt:dbTime(r.occurred_at),
 idempotencyKey:String(r.idempotency_key),previousEventId:r.previous_event_id===null?null:String(r.previous_event_id),
 ...(r.reason_code?{reasonCode:String(r.reason_code)}:{}),...(r.validation_report_ref?{validationReportRef:String(r.validation_report_ref)}:{}),
 eventFingerprint:String(r.event_fingerprint),
});
const stateOf=(type:ImportEvent["eventType"]):ImportLifecycleSnapshot["state"]=>{
 const states:Record<ImportEvent["eventType"],ImportLifecycleSnapshot["state"]>={
  RECEIPT_RECORDED:"RECEIVED",TRANSPORT_VALIDATION_PASSED:"TRANSPORT_VALIDATED",
  TRANSPORT_VALIDATION_FAILED:"TRANSPORT_REJECTED",IDENTITY_QUARANTINED:"IDENTITY_QUARANTINED",
  IMPORT_COMMITTED:"IMPORTED",IMPORT_REJECTED:"REJECTED",
 };
 return states[type];
};
const tenant=async(tx:SourceImportTransaction,id:string)=>{required(id,128,"TENANT_ID_INVALID");await tx.query("SELECT set_config('helixis.tenant_id',$1,true)",[id]);};
const lock=async(tx:SourceImportTransaction,key:string)=>{await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[key]);};
export function sourceReceiptFingerprint(r:NormalizedSourceReceipt):string{return "sha256:"+hash(withoutFingerprint(r as unknown as Record<string,unknown>,"receiptFingerprint"));}
export function importEventFingerprint(e:ImportEvent):string{return "sha256:"+hash(withoutFingerprint(e as unknown as Record<string,unknown>,"eventFingerprint"));}
/** Persists provenance metadata/digests only. The adapter has no payload-byte or network API. */
export class PostgresSourceReceiptImportEventRepository implements SourceReceiptRepository,ImportEventRepository {
 constructor(private readonly database:SourceImportTransactionalDatabase){}
 async appendReceipt(r:NormalizedSourceReceipt):Promise<"APPENDED"|"ALREADY_RECORDED">{
  const issues=validateSourceReceipt(r);if(issues.length)throw new Error("SOURCE_RECEIPT_INVALID:"+issues.join(","));
  if(r.receiptFingerprint!==sourceReceiptFingerprint(r))throw new Error("SOURCE_RECEIPT_FINGERPRINT_INVALID");
  required(r.tenantId,128,"TENANT_ID_INVALID");time(r.receivedAt);
  return this.database.transaction(async tx=>{
   await tenant(tx,r.tenantId);await lock(tx,"source-receipt:"+r.tenantId+":"+r.integrationRegistrationId);
   const prior=await tx.query("SELECT receipt_fingerprint FROM public.helixis_source_receipts WHERE tenant_id=$1 AND integration_registration_id=$2 AND idempotency_key=$3",[r.tenantId,r.integrationRegistrationId,r.idempotencyKey]);
   if(prior.rows.length){if(prior.rows[0].receipt_fingerprint===r.receiptFingerprint)return "ALREADY_RECORDED";throw new Error("SOURCE_RECEIPT_IDEMPOTENCY_CONFLICT");}
   await tx.query("INSERT INTO public.helixis_source_receipts(tenant_id,receipt_id,import_id,integration_registration_id,connection_authorization_id,publisher_ref,integration_ref,connector_version,artifact_digest,source_system_ref,source_instance_ref,source_record_ref,source_record_version,payload_digest,payload_media_type,received_at,source_created_at,source_updated_at,coverage,idempotency_key,receipt_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21)",
    [r.tenantId,r.receiptId,r.importId,r.integrationRegistrationId,r.connectionAuthorizationId,r.publisherRef,r.integrationRef,r.connectorVersion,r.artifactDigest,r.sourceSystemRef,r.sourceInstanceRef,r.sourceRecordRef,r.sourceRecordVersion,r.payloadDigest,r.payloadMediaType,r.receivedAt,r.sourceCreatedAt??null,r.sourceUpdatedAt??null,JSON.stringify(r.coverage),r.idempotencyKey,r.receiptFingerprint]);
   return "APPENDED";
  });
 }
 async getReceipt(tenantIdValue:string,receiptId:string):Promise<NormalizedSourceReceipt|null>{
  required(receiptId,160,"RECEIPT_ID_INVALID");
  return this.database.transaction(async tx=>{await tenant(tx,tenantIdValue);const q=await tx.query("SELECT * FROM public.helixis_source_receipts WHERE tenant_id=$1 AND receipt_id=$2",[tenantIdValue,receiptId]);return q.rows.length?mapReceipt(q.rows[0]):null;});
 }
 async appendEvent(e:ImportEvent,expectedVersion:number):Promise<"APPENDED"|"ALREADY_RECORDED">{
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0)throw new Error("SOURCE_IMPORT_EXPECTED_VERSION_INVALID");
  if(e.eventFingerprint!==importEventFingerprint(e))throw new Error("SOURCE_IMPORT_EVENT_FINGERPRINT_INVALID");
  required(e.tenantId,128,"TENANT_ID_INVALID");required(e.importId,160,"IMPORT_ID_INVALID");time(e.occurredAt);
  return this.database.transaction(async tx=>{
   await tenant(tx,e.tenantId);await lock(tx,"import-event:"+e.tenantId+":"+e.importId);
   const prior=await tx.query("SELECT event_fingerprint FROM public.helixis_import_events WHERE tenant_id=$1 AND import_id=$2 AND idempotency_key=$3",[e.tenantId,e.importId,e.idempotencyKey]);
   if(prior.rows.length){if(prior.rows[0].event_fingerprint===e.eventFingerprint)return "ALREADY_RECORDED";throw new Error("SOURCE_IMPORT_IDEMPOTENCY_CONFLICT");}
   const q=await tx.query("SELECT * FROM public.helixis_import_events WHERE tenant_id=$1 AND import_id=$2 ORDER BY sequence DESC LIMIT 1",[e.tenantId,e.importId]);
   const previous=q.rows.length?mapEvent(q.rows[0]):null;
   const current=previous?{tenantId:previous.tenantId,importId:previous.importId,receiptId:previous.receiptId,
    state:stateOf(previous.eventType),version:previous.sequence,lastEventId:previous.eventId}:null;
   if((current?.version??0)!==expectedVersion)throw new Error("SOURCE_IMPORT_VERSION_CONFLICT");
   const issues=validateImportEventTransition(current,e);if(issues.length)throw new Error("SOURCE_IMPORT_EVENT_INVALID:"+issues.join(","));
   await tx.query("INSERT INTO public.helixis_import_events(tenant_id,import_id,receipt_id,event_id,sequence,event_type,occurred_at,idempotency_key,previous_event_id,reason_code,validation_report_ref,event_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    [e.tenantId,e.importId,e.receiptId,e.eventId,e.sequence,e.eventType,e.occurredAt,e.idempotencyKey,e.previousEventId,e.reasonCode??null,e.validationReportRef??null,e.eventFingerprint]);
   return "APPENDED";
  });
 }
 async listEvents(tenantIdValue:string,importId:string):Promise<ImportEvent[]>{
  required(importId,160,"IMPORT_ID_INVALID");
  return this.database.transaction(async tx=>{await tenant(tx,tenantIdValue);const q=await tx.query("SELECT * FROM public.helixis_import_events WHERE tenant_id=$1 AND import_id=$2 ORDER BY sequence",[tenantIdValue,importId]);return q.rows.map(mapEvent);});
 }
}
