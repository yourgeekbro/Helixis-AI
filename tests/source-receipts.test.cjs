const test=require("node:test");const assert=require("node:assert/strict");
const {validateSourceReceipt,validateImportEventTransition,nextImportLifecycleSnapshot}=require("../.test-dist/lib/domain/integration/source-receipts.js");
const {sourceReceiptFingerprint,importEventFingerprint}=require("../.test-dist/lib/domain/integration/postgres-source-receipt-import-event-repository.js");
const receipt=()=>({schemaVersion:"1.0",receiptId:"r1",importId:"i1",tenantId:"t1",integrationRegistrationId:"reg1",
connectionAuthorizationId:"auth1",publisherRef:"pub",integrationRef:"int",connectorVersion:"1.0.0",
artifactDigest:"sha256:"+"a".repeat(64),sourceSystemRef:"src",sourceInstanceRef:"instance",sourceRecordRef:"record",
sourceRecordVersion:"v1",payloadDigest:"sha256:"+"b".repeat(64),payloadMediaType:"application/fhir+json",
receivedAt:"2026-12-30T08:00:00.000Z",coverage:{retrievalMode:"FULL",completeness:"UNKNOWN",limitationCodes:[]},
idempotencyKey:"once",receiptFingerprint:""});
const event=(overrides={})=>({schemaVersion:"1.0",eventId:"e1",tenantId:"t1",importId:"i1",receiptId:"r1",
sequence:1,eventType:"RECEIPT_RECORDED",occurredAt:"2026-12-30T08:00:01.000Z",idempotencyKey:"event1",
previousEventId:null,eventFingerprint:"",...overrides});
test("source receipt requires immutable identities, digests, timestamps and explicit coverage",()=>{
 const r=receipt();r.receiptFingerprint=sourceReceiptFingerprint(r);assert.deepEqual(validateSourceReceipt(r),[]);
 assert.ok(validateSourceReceipt({...r,payloadDigest:"not-a-digest"}).includes("PAYLOAD_DIGEST_INVALID"));
 assert.ok(validateSourceReceipt({...r,coverage:{...r.coverage,limitationCodes:["x","x"]}}).includes("COVERAGE_INVALID"));
});
test("receipt fingerprint binds all normalized metadata",()=>{
 const r=receipt();r.receiptFingerprint=sourceReceiptFingerprint(r);assert.equal(r.receiptFingerprint,sourceReceiptFingerprint(r));
 assert.notEqual(r.receiptFingerprint,sourceReceiptFingerprint({...r,sourceRecordVersion:"v2"}));
});
test("import event chain enforces sequence, predecessor, scope and lifecycle",()=>{
 const first=event();first.eventFingerprint=importEventFingerprint(first);
 assert.deepEqual(validateImportEventTransition(null,first),[]);
 const snapshot=nextImportLifecycleSnapshot(null,first);
 const passed=event({eventId:"e2",sequence:2,eventType:"TRANSPORT_VALIDATION_PASSED",previousEventId:"e1",
 idempotencyKey:"event2",validationReportRef:"report",occurredAt:"2026-12-30T08:00:02.000Z"});
 passed.eventFingerprint=importEventFingerprint(passed);assert.deepEqual(validateImportEventTransition(snapshot,passed),[]);
 const invalid=event({eventId:"e3",sequence:2,eventType:"IMPORT_COMMITTED",previousEventId:"wrong",idempotencyKey:"event3"});
 assert.ok(validateImportEventTransition(snapshot,invalid).includes("EVENT_CHAIN_MISMATCH"));
 const imported=nextImportLifecycleSnapshot(snapshot,passed);
 const committed=event({eventId:"e3",sequence:3,eventType:"IMPORT_COMMITTED",previousEventId:"e2",idempotencyKey:"event3"});
 assert.deepEqual(validateImportEventTransition(imported,committed),[]);
 const terminal=nextImportLifecycleSnapshot(imported,committed);
 assert.ok(validateImportEventTransition(terminal,event({eventId:"e4",sequence:4,previousEventId:"e3",idempotencyKey:"event4"})).includes("EVENT_TRANSITION_INVALID"));
});
test("event fingerprint binds predecessor and event semantics",()=>{
 const e=event();const digest=importEventFingerprint(e);
 assert.equal(digest,importEventFingerprint(e));assert.notEqual(digest,importEventFingerprint({...e,previousEventId:"other"}));
});
