const test = require("node:test");
const assert = require("node:assert/strict");
const { PostgresClaimProofAuditRepository } = require("../.test-dist/lib/server/clinical/postgres-claim-proof-audit-repository.js");

function fixture(overrides = {}) {
  return Object.freeze({
    schemaVersion: 1,
    eventType: "CLINICAL_CLAIM_PROOF_READ",
    occurredAt: "2026-12-29T10:00:00.000Z",
    requestId: "request-a",
    actor: Object.freeze({ issuer: "https://issuer.example", subject: "actor-a" }),
    tenantId: "tenant-a",
    action: "READ_ONE",
    outcome: "SUCCESS",
    ...overrides,
  });
}

test("audit append sets tenant context and inserts normalized metadata columns", async () => {
  const calls = [];
  const repository = new PostgresClaimProofAuditRepository({
    async transaction(work) {
      return work({ async query(sql, parameters = []) {
        calls.push({ sql, parameters });
        if (sql.includes("RETURNING request_id")) return { rows: [{ request_id: "request-a" }] };
        return { rows: [] };
      } });
    },
  });
  assert.equal(await repository.append(fixture()), "APPENDED");
  assert.match(calls[0].sql, /set_config\('helixis\.tenant_id'/);
  assert.equal(calls[0].parameters[0], "tenant-a");
  assert.match(calls[1].sql, /ON CONFLICT DO NOTHING/);
  assert.doesNotMatch(calls[1].sql, /event_data|jsonb/);
  assert.equal(calls[1].parameters.length, 11);
  assert.equal(calls[1].parameters[2], "https://issuer.example");
});

test("audit append treats identical request retry as idempotent", async () => {
  const repository = new PostgresClaimProofAuditRepository({
    async transaction(work) {
      return work({ async query(sql) {
        if (sql.includes("RETURNING request_id")) return { rows: [] };
        return { rows: [{ event_fingerprint: require("node:crypto").createHash("sha256").update(JSON.stringify(fixture())).digest("hex") }] };
      } });
    },
  });
  assert.equal(await repository.append(fixture()), "ALREADY_RECORDED");
});

test("audit append rejects request ID reuse with different event and unsupported payload fields", async () => {
  const repository = new PostgresClaimProofAuditRepository({
    async transaction(work) {
      return work({ async query(sql) {
        if (sql.includes("RETURNING request_id")) return { rows: [] };
        return { rows: [{ event_fingerprint: "0".repeat(64) }] };
      } });
    },
  });
  await assert.rejects(() => repository.append(fixture()), /already used/);
  await assert.rejects(() => repository.append({ ...fixture(), subjectRef: "must-not-be-stored" }), /unsupported fields/);
  await assert.rejects(() => repository.append({ ...fixture(), actor: { issuer: "issuer", subject: "actor", secret: "no" } }), /unsupported fields/);
});

test("audit append requires a reason for denied and failed outcomes", async () => {
  const repository = new PostgresClaimProofAuditRepository({ async transaction() { throw new Error("must not start transaction"); } });
  await assert.rejects(() => repository.append(fixture({ outcome: "DENIED" })), /validation/);
});
