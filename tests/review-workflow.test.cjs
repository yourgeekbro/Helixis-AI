const test = require("node:test");
const assert = require("node:assert/strict");
const { recordClinicianReview } = require("../.test-dist/lib/domain/clinical/review-workflow.js");
const { reconcileMedicationEvidence } = require("../.test-dist/lib/domain/clinical/reconciliation.js");
const { syntheticMedicationAssertions, completeMedicationCoverage } = require("../.test-dist/lib/domain/clinical/fixtures/medication-evidence.js");

function setup() {
  const result = reconcileMedicationEvidence({
    assertions: syntheticMedicationAssertions,
    coverage: [completeMedicationCoverage],
    policy: { asOf: "2026-12-29T12:00:00.000Z", staleAfterMs: 86400000 * 30 },
  });
  const group = result.groups[0];
  const reviewer = {
    actorId: "user-verified-42",
    displayName: "Verified Reviewer",
    role: "CONSULTANT",
    tenantId: "tenant-alpha",
    canReviewMedicationEvidence: true,
  };
  const entries = [];
  const keys = new Map();
  const repository = {
    async appendIfAbsent(input) {
      const key = input.tenantId + ":" + input.idempotencyKey;
      const prior = keys.get(key);
      if (prior) {
        if (prior.fingerprint !== input.requestFingerprint) throw new Error("Idempotency key reused with different request.");
        return { created: false, decision: prior.decision };
      }
      entries.push(input);
      keys.set(key, { fingerprint: input.requestFingerprint, decision: input.decision });
      return { created: true, decision: input.decision };
    },
  };
  let sequence = 0;
  const dependencies = {
    repository,
    now: () => "2026-12-29T12:00:00.000Z",
    createDecisionId: () => "server-decision-" + (++sequence),
  };
  const request = {
    medicationGroupKey: group.groupKey,
    outcome: "DEFERRED",
    rationale: "Conflicting source assertions require follow-up.",
    referencedAssertionIds: group.assertions.map((item) => item.id),
    idempotencyKey: "review-request-001",
  };
  return { group, reviewer, repository, entries, request, dependencies };
}

test("records a review with server-derived actor and timestamp", async () => {
  const ctx = setup();
  const result = await recordClinicianReview(ctx.request, ctx.reviewer, ctx.group, ctx.dependencies);
  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.decision.actor.id, "user-verified-42");
  assert.equal(result.decision.actor.displayName, "Verified Reviewer");
  assert.equal(result.decision.decidedAt, "2026-12-29T12:00:00.000Z");
  assert.equal(ctx.entries.length, 1);
});

test("rejects unauthorized reviewers and missing tenant scope", async () => {
  const ctx = setup();
  const denied = await recordClinicianReview(ctx.request, { ...ctx.reviewer, canReviewMedicationEvidence: false }, ctx.group, ctx.dependencies);
  assert.equal(denied.ok, false);
  assert.ok(denied.issues.some((item) => item.includes("not authorized")));
  const noTenant = await recordClinicianReview(ctx.request, { ...ctx.reviewer, tenantId: " " }, ctx.group, ctx.dependencies);
  assert.equal(noTenant.ok, false);
  assert.equal(ctx.entries.length, 0);
});

test("rejects assertions outside the selected medication group", async () => {
  const ctx = setup();
  const result = await recordClinicianReview({ ...ctx.request, referencedAssertionIds: ["foreign-assertion"] }, ctx.reviewer, ctx.group, ctx.dependencies);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((item) => item.includes("not part")));
  assert.equal(ctx.entries.length, 0);
});

test("idempotent retry returns the original decision without appending again", async () => {
  const ctx = setup();
  const first = await recordClinicianReview(ctx.request, ctx.reviewer, ctx.group, ctx.dependencies);
  const retry = await recordClinicianReview(ctx.request, ctx.reviewer, ctx.group, ctx.dependencies);
  assert.equal(first.ok, true);
  assert.equal(retry.ok, true);
  assert.equal(first.decision.id, retry.decision.id);
  assert.equal(retry.created, false);
  assert.equal(ctx.entries.length, 1);
});

test("requires rationale and unique assertion references", async () => {
  const ctx = setup();
  const result = await recordClinicianReview({ ...ctx.request, rationale: " ", referencedAssertionIds: [ctx.request.referencedAssertionIds[0], ctx.request.referencedAssertionIds[0]] }, ctx.reviewer, ctx.group, ctx.dependencies);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((item) => item.includes("rationale")));
  assert.ok(result.issues.some((item) => item.includes("unique")));
  assert.equal(ctx.entries.length, 0);
});
