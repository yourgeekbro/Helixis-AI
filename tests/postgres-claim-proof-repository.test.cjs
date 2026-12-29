const test = require("node:test");
const assert = require("node:assert/strict");
const { PostgresClaimProofRepository } = require("../.test-dist/lib/domain/clinical/postgres-claim-proof-repository.js");

const claim = {
  id: "claim-synthetic-1",
  medication: { display: "Synthetic medication" },
  expectedStatus: "ACTIVE",
  asOf: "2026-12-29T09:00:00.000Z",
  evidenceAssertionIds: ["assertion-a"],
  coverageRequirements: [{ sourceIds: ["source-a"], scope: "MEDICATION_HISTORY", periodStart: "2026-12-01T00:00:00.000Z", periodEnd: "2026-12-29T00:00:00.000Z" }],
};
const proof = {
  claimId: claim.id, statement: "Synthetic evidence statement", status: "PROVEN",
  evaluatedAt: "2026-12-29T10:00:00.000Z",
  checks: { evidenceComplete: true, provenanceValid: true, temporalContextValid: true, sourceCoverageComplete: true, evidenceFresh: true, assertionsAgree: true, expectedStatusSupported: true },
  evidenceAssertionIds: ["assertion-a"],
  evidenceSources: [{ assertionId: "assertion-a", sourceId: "source-a", sourceKind: "OTHER", sourceDisplayName: "Synthetic source", sourceRecordId: "opaque-ref", capturedAt: "2026-12-29T08:00:00.000Z", assertedStatus: "ACTIVE", effectiveFrom: "2026-12-01T00:00:00.000Z", effectiveTo: null, recordedAt: "2026-12-29T08:00:00.000Z" }],
  reasons: ["Synthetic proof fixture"],
};

test("claim proof repository scopes transaction and appends immutable snapshot plus evidence link", async () => {
  const calls = [];
  const repository = new PostgresClaimProofRepository({
    async transaction(work) {
      return work({ async query(sql, parameters = []) {
        calls.push({ sql, parameters });
        if (sql.includes("SELECT assertion_id")) return { rows: [{ assertion_id: "assertion-a" }] };
        return { rows: [] };
      } });
    },
  });
  await repository.append({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-a", claim, proof });
  assert.match(calls[0].sql, /set_config\('helixis\.tenant_id'/);
  assert.match(calls[1].sql, /tenant_id = \$1 AND subject_ref = \$2/);
  assert.match(calls[2].sql, /INSERT INTO helixis_claim_proofs/);
  assert.match(calls[3].sql, /INSERT INTO helixis_claim_proof_assertions/);
  assert.equal(calls[2].parameters[6], JSON.stringify(claim));
  assert.equal(calls[2].parameters[7], JSON.stringify(proof));
});

test("claim proof repository rejects missing or cross-subject evidence before inserting proof", async () => {
  let inserts = 0;
  const repository = new PostgresClaimProofRepository({
    async transaction(work) {
      return work({ async query(sql) {
        if (sql.includes("SELECT assertion_id")) return { rows: [] };
        if (sql.includes("INSERT INTO")) inserts++;
        return { rows: [] };
      } });
    },
  });
  await assert.rejects(() => repository.append({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-a", claim, proof }), /same tenant and subject/);
  assert.equal(inserts, 0);
});

test("claim proof repository rejects a claim/proof evidence mismatch before opening a transaction", async () => {
  let transactions = 0;
  const repository = new PostgresClaimProofRepository({ async transaction() { transactions++; throw new Error("unexpected"); } });
  await assert.rejects(() => repository.append({
    tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-a", claim,
    proof: { ...proof, evidenceAssertionIds: ["assertion-other"] },
  }), /exactly match/);
  assert.equal(transactions, 0);
});
