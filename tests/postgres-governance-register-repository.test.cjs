const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { PostgresGovernanceRegisterRepository } = require("../.test-dist/lib/domain/governance/postgres-governance-register-repository.js");

const snapshot = { registerId: "register-a", profileVersion: "P30-v1",
  decision: "BLOCKED", gates: [], approvals: [], openRisks: [] };
const base = { tenantId: "tenant-a", registerId: "register-a", version: 1,
  previousVersion: null, idempotencyKey: "request-00000001",
  actor: { issuer: "https://issuer.example", subject: "operator-1" }, snapshot };

function fakeDatabase() {
  const records = [];
  return {
    records,
    database: { async transaction(work) {
      const tx = { async query(sql, params = []) {
        if (sql.includes("set_config")) return { rows: [] };
        if (sql.includes("INSERT INTO helixis_governance_register_versions")) {
          const [tenantId, registerId, version, previousVersion, idempotencyKey,
            profileVersion, decision, json, digest, fingerprint, issuer, subject] = params;
          const existing = records.find(r => r.tenant_id === tenantId &&
            r.register_id === registerId && r.idempotency_key === idempotencyKey);
          if (existing) return { rows: [] };
          if (records.some(r => r.tenant_id === tenantId && r.register_id === registerId && r.register_version === version)) return { rows: [] };
          const record = { tenant_id: tenantId, register_id: registerId, register_version: version,
            previous_version: previousVersion, profile_version: profileVersion, decision,
            register_snapshot: JSON.parse(json), snapshot_sha256: digest,
            request_fingerprint: fingerprint, created_at: "2026-12-29T12:00:00.000Z",
            actor_issuer: issuer, actor_subject: subject, idempotency_key: idempotencyKey };
          records.push(record); return { rows: [record] };
        }
        if (sql.includes("WHERE tenant_id = $1 AND register_id = $2 AND idempotency_key = $3")) {
          return { rows: records.filter(r => r.tenant_id === params[0] && r.register_id === params[1] && r.idempotency_key === params[2]) };
        }
        if (sql.includes("register_version = $3")) return { rows: records.filter(r => r.tenant_id === params[0] && r.register_id === params[1] && r.register_version === params[2]) };
        if (sql.includes("ORDER BY register_version DESC")) return { rows: records.filter(r => r.tenant_id === params[0] && r.register_id === params[1] && (params[2] === null || r.register_version < params[2])).sort((a,b)=>b.register_version-a.register_version).slice(0,params[3]) };
        throw new Error("Unexpected SQL: " + sql);
      } };
      return work(tx);
    } },
  };
}

test("append stores canonical digest and idempotent retry returns the original version", async () => {
  const fake = fakeDatabase();
  const repository = new PostgresGovernanceRegisterRepository(fake.database);
  const first = await repository.append(base);
  assert.equal(first.status, "APPENDED");
  const canonical = JSON.stringify({ approvals: [], decision: "BLOCKED", gates: [],
    openRisks: [], profileVersion: "P30-v1", registerId: "register-a" });
  assert.equal(first.record.snapshotSha256, createHash("sha256").update(canonical).digest("hex"));
  const retry = await repository.append(base);
  assert.equal(retry.status, "ALREADY_RECORDED");
  assert.equal(fake.records.length, 1);
});

test("idempotency key reuse with changed content fails closed", async () => {
  const fake = fakeDatabase();
  const repository = new PostgresGovernanceRegisterRepository(fake.database);
  await repository.append(base);
  await assert.rejects(() => repository.append({ ...base,
    snapshot: { ...snapshot, decision: "INSTITUTIONALLY_APPROVED" } }),
    /idempotency-key reuse/);
});

test("version sequence and snapshot identity are enforced before SQL", async () => {
  const fake = fakeDatabase();
  const repository = new PostgresGovernanceRegisterRepository(fake.database);
  await assert.rejects(() => repository.append({ ...base, version: 3, previousVersion: 1 }), /sequential/);
  await assert.rejects(() => repository.append({ ...base, snapshot: { ...snapshot, registerId: "other" } }), /identity/);
  assert.equal(fake.records.length, 0);
});

test("read APIs are tenant-scoped and pagination is bounded", async () => {
  const fake = fakeDatabase();
  const repository = new PostgresGovernanceRegisterRepository(fake.database);
  await repository.append(base);
  assert.equal((await repository.get({ tenantId: "tenant-b", registerId: "register-a", version: 1 })), null);
  await assert.rejects(() => repository.list({ tenantId: "tenant-a", registerId: "register-a", limit: 101 }), /between 1 and 100/);
  assert.equal((await repository.list({ tenantId: "tenant-a", registerId: "register-a" })).length, 1);
});


test("read rejects a stored register snapshot whose content no longer matches its digest", async () => {
  const fake = fakeDatabase();
  const repository = new PostgresGovernanceRegisterRepository(fake.database);
  await repository.append(base);
  fake.records[0].register_snapshot.decision = "INSTITUTIONALLY_APPROVED";
  await assert.rejects(() => repository.get({ tenantId: "tenant-a", registerId: "register-a", version: 1 }),
    /snapshot digest mismatch/);
});
