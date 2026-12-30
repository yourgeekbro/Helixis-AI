const test=require("node:test");const assert=require("node:assert/strict");
const {sourceReceiptFingerprint,importEventFingerprint}=require("../.test-dist/lib/domain/integration/postgres-source-receipt-import-event-repository.js");
const receipt=()=>({schemaVersion:"1.0",receiptId:"r1",importId:"i1",tenantId:"t1",integrationRegistrationId:"reg1",
connectionAuthorizationId:"auth1",publisherRef:"pub",integrationRef:"int",connectorVersion:"1.0.0",
artifactDigest:"sha256:"+"a".repeat(64),sourceSystemRef:"src",sourceInstanceRef:"instance",sourceRecordRef:"record",
sourceRecordVersion:"v1",payloadDigest:"sha256:"+"b".repeat(64),payloadMediaType:"application/fhir+json",
receivedAt:"2026-12-30T08:00:00.000Z",coverage:{retrievalMode:"FULL",completeness:"UNKNOWN",limitationCodes:[]},
idempotencyKey:"once",receiptFingerprint:""});
const event=()=>({schemaVersion:"1.0",eventId:"e1",tenantId:"t1",importId:"i1",receiptId:"r1",sequence:1,
eventType:"RECEIPT_RECORDED",occurredAt:"2026-12-30T08:00:01.000Z",idempotencyKey:"event1",
previousEventId:null,eventFingerprint:""});
test("canonical receipt fingerprint is prefixed SHA-256 and binds all metadata",()=>{
 const r=receipt();r.receiptFingerprint=sourceReceiptFingerprint(r);assert.match(r.receiptFingerprint,/^sha256:[a-f0-9]{64}$/);
 assert.equal(r.receiptFingerprint,sourceReceiptFingerprint(r));
 assert.notEqual(r.receiptFingerprint,sourceReceiptFingerprint({...r,sourceRecordVersion:"v2"}));
});
test("canonical event fingerprint binds predecessor and event semantics",()=>{
 const e=event();e.eventFingerprint=importEventFingerprint(e);assert.match(e.eventFingerprint,/^sha256:[a-f0-9]{64}$/);
 assert.equal(e.eventFingerprint,importEventFingerprint(e));
 assert.notEqual(e.eventFingerprint,importEventFingerprint({...e,previousEventId:"other"}));
});
