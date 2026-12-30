const test = require("node:test");
const assert = require("node:assert/strict");
const { PostgresClaimProofReadRepository } = require("../.test-dist/lib/domain/clinical/postgres-claim-proof-read-repository.js");

const row = {
  proof_id: "proof-1", claim_id: "claim-1", proof_status: "CONFLICTED",
  evaluated_at: new Date("2026-12-29T10:00:00.000Z"),
  created_at: new Date("2026-12-29T10:01:00.000Z"),
  claim_snapshot: { id: "claim-1", evidenceAssertionIds: ["assertion-a", "assertion-b"] },
  proof_snapshot: { claimId: "claim-1", status: "CONFLICTED", evidenceAssertionIds: ["assertion-a", "assertion-b"], reasons: ["Conflicting assertions"] },
  evidence_assertion_ids: ["assertion-a", "assertion-b"],
};

function fixture(rows = [row]) {
  const calls = [];
  const database = { async transaction(work) {
    return work({ async query(sql, parameters = []) {
      calls.push({ sql, parameters });
      if (sql.includes("set_config")) return { rows: [] };
      return { rows };
    }});
  }};
  return { repository: new PostgresClaimProofReadRepository(database), calls };
}

test("get returns the persisted snapshot and linked assertion IDs without recalculating proof", async () => {
  const ctx = fixture();
  const result = await ctx.repository.get({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-1" });
  assert.equal(result.status, "CONFLICTED");
  assert.deepEqual(result.evidenceAssertionIds, ["assertion-a", "assertion-b"]);
  assert.deepEqual(result.proof.reasons, ["Conflicting assertions"]);
  assert.match(ctx.calls[0].sql, /set_config\('helixis\.tenant_id'/);
  assert.match(ctx.calls[1].sql, /p\.tenant_id = \$1 AND p\.subject_ref = \$2 AND p\.proof_id = \$3/);
  assert.doesNotMatch(ctx.calls[1].sql, /proveMedicationStatusClaim/);
});

test("get returns null when no proof exists in the requested scope", async () => {
  const ctx = fixture([]);
  assert.equal(await ctx.repository.get({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "missing" }), null);
});

test("list is scoped, bounded, newest-first, and supports a stable composite cursor", async () => {
  const ctx = fixture([row]);
  const result = await ctx.repository.list({ tenantId: "tenant-a", subjectRef: "subject-a", limit: 10, before: { evaluatedAt: "2026-12-30T00:00:00.000Z", proofId: "proof-older" } });
  assert.equal(result.length, 1);
  assert.equal(ctx.calls[1].parameters[0], "tenant-a");
  assert.equal(ctx.calls[1].parameters[1], "subject-a");
  assert.equal(ctx.calls[1].parameters[2], "2026-12-30T00:00:00.000Z");
  assert.equal(ctx.calls[1].parameters[3], "proof-older");
  assert.equal(ctx.calls[1].parameters[4], 10);
  assert.match(ctx.calls[1].sql, /\(p\.evaluated_at, p\.proof_id\) < \(\$3::timestamptz, \$4::text\)/);
  assert.match(ctx.calls[1].sql, /ORDER BY p\.evaluated_at DESC, p\.proof_id DESC/);
});

test("list permits one internal lookahead row and rejects larger limits or invalid cursors", async () => {
  let transactions = 0;
  const repository = new PostgresClaimProofReadRepository({ async transaction(work) { transactions++; return work({ async query() { return { rows: [] }; } }); } });
  assert.deepEqual(await repository.list({ tenantId: "tenant-a", subjectRef: "subject-a", limit: 101 }), []);
  await assert.rejects(() => repository.list({ tenantId: "tenant-a", subjectRef: "subject-a", limit: 102 }), /between 1 and 101/);
  await assert.rejects(() => repository.list({ tenantId: "tenant-a", subjectRef: "subject-a", before: { evaluatedAt: "not-a-date", proofId: "proof" } }), /valid evaluatedAt date-time and proof ID/);
  await assert.rejects(() => repository.list({ tenantId: "tenant-a", subjectRef: "subject-a", before: { evaluatedAt: "2026-12-30T00:00:00.000Z", proofId: " " } }), /valid evaluatedAt date-time and proof ID/);
  assert.equal(transactions, 1);
});

test("read rejects inconsistent indexed status or evidence links rather than silently repairing the snapshot", async () => {
  const mismatch = fixture([{ ...row, proof_status: "PROVEN" }]);
  await assert.rejects(() => mismatch.repository.get({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-1" }), /metadata does not match/);
  const missingLink = fixture([{ ...row, evidence_assertion_ids: ["assertion-a"] }]);
  await assert.rejects(() => missingLink.repository.get({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-1" }), /evidence links do not match/);
});
