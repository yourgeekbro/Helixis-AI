const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PostgresReviewDecisionRepository,
  IdempotencyKeyReuseError,
} = require("../.test-dist/lib/domain/clinical/postgres-review-repository.js");

function fixture() {
  const stored = new Map();
  const queries = [];
  const database = {
    async transaction(work) {
      const transaction = {
        async query(sql, parameters = []) {
          queries.push({ sql, parameters });
          if (sql.includes("set_config")) return { rows: [] };
          if (sql.includes("INSERT INTO helixis_review_decisions")) {
            const [tenant, id, group, key, fingerprint, supersedes, json] = parameters;
            const mapKey = tenant + ":" + key;
            if (stored.has(mapKey)) return { rows: [] };
            const row = { decision_data: JSON.parse(json), request_fingerprint: fingerprint, group, id, supersedes };
            stored.set(mapKey, row);
            return { rows: [row] };
          }
          if (sql.includes("SELECT decision_data")) {
            const [tenant, key] = parameters;
            const row = stored.get(tenant + ":" + key);
            return { rows: row ? [row] : [] };
          }
          throw new Error("Unexpected SQL in adapter test: " + sql);
        },
      };
      return work(transaction);
    },
  };
  const decision = {
    id: "decision-1",
    medicationDisplay: "Synthetic medication",
    outcome: "DEFERRED",
    actor: { id: "reviewer-1", displayName: "Synthetic reviewer", role: "CONSULTANT" },
    decidedAt: "2026-12-29T12:00:00.000Z",
    rationale: "Conflicting source assertions require follow-up.",
    referencedAssertionIds: ["assertion-a", "assertion-b"],
  };
  const input = {
    tenantId: "tenant-a",
    medicationGroupKey: "medication:synthetic",
    idempotencyKey: "key-1",
    requestFingerprint: JSON.stringify({
      actorId: "reviewer-1",
      medicationGroupKey: "medication:synthetic",
      outcome: "DEFERRED",
      rationale: decision.rationale,
      referencedAssertionIds: ["assertion-a", "assertion-b"],
      supersedesDecisionId: null,
    }),
    decision,
  };
  return { repository: new PostgresReviewDecisionRepository(database), input, stored, queries };
}

test("sets tenant context inside the transaction and appends a decision", async () => {
  const ctx = fixture();
  const result = await ctx.repository.appendIfAbsent(ctx.input);
  assert.equal(result.created, true);
  assert.deepEqual(result.decision, ctx.input.decision);
  assert.match(ctx.queries[0].sql, /set_config\('helixis\.tenant_id', \$1, true\)/);
  assert.equal(ctx.queries[0].parameters[0], "tenant-a");
  assert.equal(ctx.stored.size, 1);
});

test("returns the original decision on an identical retry", async () => {
  const ctx = fixture();
  const first = await ctx.repository.appendIfAbsent(ctx.input);
  const retry = await ctx.repository.appendIfAbsent({ ...ctx.input, decision: { ...ctx.input.decision, id: "new-id" } });
  assert.equal(first.created, true);
  assert.equal(retry.created, false);
  assert.equal(retry.decision.id, "decision-1");
  assert.equal(ctx.stored.size, 1);
});

test("rejects idempotency key reuse with a different fingerprint", async () => {
  const ctx = fixture();
  await ctx.repository.appendIfAbsent(ctx.input);
  await assert.rejects(
    () => ctx.repository.appendIfAbsent({ ...ctx.input, requestFingerprint: ctx.input.requestFingerprint.replace("DEFERRED", "ACCEPTED") }),
    IdempotencyKeyReuseError,
  );
  assert.equal(ctx.stored.size, 1);
});

test("migration declares forced tenant RLS and immutable rows", async () => {
  const fs = require("node:fs");
  const migration = fs.readFileSync("db/migrations/0001_review_decisions.sql", "utf8");
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /current_setting\('helixis\.tenant_id', true\)/);
  assert.match(migration, /BEFORE UPDATE OR DELETE/);
  assert.match(migration, /UNIQUE \(tenant_id, idempotency_key\)/);
});
