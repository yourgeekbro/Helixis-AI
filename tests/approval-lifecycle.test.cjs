const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const { recordApprovalLifecycleEvent, reduceApprovalLifecycle } =
  require("../.test-dist/lib/server/governance/approval-lifecycle.js");
const { canonicalizeGovernancePayload } =
  require("../.test-dist/lib/server/governance/governance-signature-verifier.js");

const now = new Date("2026-12-29T12:00:00.000Z");
const pair = generateKeyPairSync("ed25519");
const trustKeys = ["SERVICE_OWNER","SECURITY","INSTITUTIONAL_AUTHORITY"].map(role => ({
  keyId: "key-" + role, subjectRef: "actor-" + role,
  publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }),
  roles: [role], allowedPurposes: ["APPROVAL_LIFECYCLE_EVENT"],
  validFrom: "2026-01-01T00:00:00.000Z", validUntil: "2027-12-31T00:00:00.000Z", revokedAt: null,
}));

function makeEvent(eventType, sequence, extra = {}) {
  const role = "SECURITY";
  const actorRole = eventType === "REQUESTED" ? "SERVICE_OWNER" :
    eventType === "APPROVED" ? "SECURITY" : "INSTITUTIONAL_AUTHORITY";
  const payload = {
    eventId: "event-" + sequence, registerId: "register-a", registerVersion: 1,
    role, sequence, eventType, actorRef: "actor-" + actorRole,
    occurredAt: "2026-12-29T11:00:00.000Z",
    approvalExpiresAt: eventType === "APPROVED" ? "2027-01-29T11:00:00.000Z" : null,
    scope: eventType === "APPROVED" ? "Institutional staging review" : null,
    reason: eventType === "REVOKED" || eventType === "SUPERSEDED" ? "Documented governance reason" : null,
    supersededByRegisterVersion: eventType === "SUPERSEDED" ? 2 : null,
    ...extra,
  };
  const canonical = canonicalizeGovernancePayload(payload);
  const message = Buffer.from("HELIXIS-GOVERNANCE-SIGNATURE-V1\nAPPROVAL_LIFECYCLE_EVENT\n" + canonical);
  const signature = { keyId: "key-" + actorRole, purpose: "APPROVAL_LIFECYCLE_EVENT",
    signedAt: "2026-12-29T11:00:00.000Z", payload,
    signature: sign(null, message, pair.privateKey).toString("base64url") };
  return { payload, signature, actorRole };
}

function fakeRepo() {
  const events = [];
  return { events, repository: {
    async list() { return [...events].sort((a,b)=>a.payload.sequence-b.payload.sequence); },
    async append(event) {
      const found = events.find(e=>e.idempotencyKey===event.idempotencyKey);
      if (found) {
        if (found.requestFingerprint!==event.requestFingerprint) throw new Error("idempotency conflict");
        return "ALREADY_RECORDED";
      }
      if (events.some(e=>e.payload.sequence===event.payload.sequence)) throw new Error("sequence conflict");
      events.push(event); return "APPENDED";
    },
  }};
}

test("approval lifecycle requires a signed request followed by role-authorized approval", async () => {
  const fake = fakeRepo();
  const request = makeEvent("REQUESTED",1);
  const first = await recordApprovalLifecycleEvent({ tenantId:"tenant-a",payload:request.payload,
    signature:request.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-0001",now });
  assert.equal(first.state.status,"PENDING");
  const approval = makeEvent("APPROVED",2);
  const second = await recordApprovalLifecycleEvent({ tenantId:"tenant-a",payload:approval.payload,
    signature:approval.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-0002",now });
  assert.equal(second.state.status,"APPROVED");
  const retry = await recordApprovalLifecycleEvent({ tenantId:"tenant-a",payload:approval.payload,
    signature:approval.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-0002",now });
  assert.equal(retry.status,"ALREADY_RECORDED");
  assert.equal(retry.state.status,"APPROVED");
});

test("approval can be revoked only by institutional authority with a reason", async () => {
  const fake = fakeRepo();
  for (const [type,seq] of [["REQUESTED",1],["APPROVED",2]]) {
    const event=makeEvent(type,seq);
    await recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:event.payload,signature:event.signature,
      trustKeys,repository:fake.repository,idempotencyKey:"request-"+seq,now});
  }
  const revoked=makeEvent("REVOKED",3);
  const result=await recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:revoked.payload,
    signature:revoked.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-3",now});
  assert.equal(result.state.status,"REVOKED");
});

test("expired approvals are derived from trusted current time", () => {
  const events=[makeEvent("REQUESTED",1).payload,makeEvent("APPROVED",2,
    {approvalExpiresAt:"2026-12-29T11:30:00.000Z"}).payload];
  assert.equal(reduceApprovalLifecycle(events,now).status,"EXPIRED");
});

test("supersession requires institutional authority and a later register version", async () => {
  const fake=fakeRepo();
  const req=makeEvent("REQUESTED",1), app=makeEvent("APPROVED",2);
  for (const event of [req,app]) await recordApprovalLifecycleEvent({tenantId:"tenant-a",
    payload:event.payload,signature:event.signature,trustKeys,repository:fake.repository,
    idempotencyKey:event.payload.eventId,now});
  const supersede=makeEvent("SUPERSEDED",3);
  const result=await recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:supersede.payload,
    signature:supersede.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-3",now});
  assert.equal(result.state.status,"SUPERSEDED");
  const invalid=makeEvent("SUPERSEDED",4,{supersededByRegisterVersion:1});
  await assert.rejects(()=>recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:invalid.payload,
    signature:invalid.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-4",now}),
    e=>e.reason==="SUPERSESSION_VERSION_INVALID");
});

test("unsigned, wrong-role, wrong-actor, and out-of-order events are rejected", async () => {
  const fake=fakeRepo(), req=makeEvent("REQUESTED",1);
  await assert.rejects(()=>recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:req.payload,
    signature:{...req.signature,signature:"A".repeat(86)},trustKeys,repository:fake.repository,
    idempotencyKey:"request-1",now}),e=>e.reason==="SIGNATURE_INVALID");
  const wrongActor=makeEvent("REQUESTED",1,{actorRef:"not-the-signer"});
  await assert.rejects(()=>recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:wrongActor.payload,
    signature:wrongActor.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-2",now}),
    e=>e.reason==="SIGNER_REFERENCE_MISMATCH");
  const approval=makeEvent("APPROVED",1);
  await assert.rejects(()=>recordApprovalLifecycleEvent({tenantId:"tenant-a",payload:approval.payload,
    signature:approval.signature,trustKeys,repository:fake.repository,idempotencyKey:"request-3",now}),
    e=>e.reason==="EVENT_TRANSITION_INVALID");
});


test("an expired approval cannot be revoked after its expiry time", () => {
  const events=[makeEvent("REQUESTED",1).payload,
    makeEvent("APPROVED",2,{approvalExpiresAt:"2026-12-29T11:30:00.000Z"}).payload,
    makeEvent("REVOKED",3,{occurredAt:"2026-12-29T11:45:00.000Z"}).payload];
  assert.throws(()=>reduceApprovalLifecycle(events,now),e=>e.reason==="EVENT_TRANSITION_INVALID");
});
