const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const { PostgresClaimProofRepository } = require("../.test-dist/lib/domain/clinical/postgres-claim-proof-repository.js");
const { PostgresClaimProofReadRepository } = require("../.test-dist/lib/domain/clinical/postgres-claim-proof-read-repository.js");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL claim proof snapshots enforce tenant scope, assertion references, and append-only records", { skip: !databaseUrl }, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 4 });
  const role = "helixis_claim_proof_" + process.pid;
  const password = randomBytes(24).toString("hex");
  let appPool;
  async function asTenant(pool, tenantId, sql, parameters = []) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('helixis.tenant_id', $1, true)", [tenantId]);
      const result = await client.query(sql, parameters);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  try {
    await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
    await admin.query(fs.readFileSync("db/migrations/0002_clinical_evidence.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0003_claim_proofs.sql", "utf8"));
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.query(`GRANT SELECT, INSERT ON helixis_evidence_sources, helixis_medication_assertions, helixis_evidence_coverage, helixis_claim_proofs, helixis_claim_proof_assertions TO ${role}`);
    const appUrl = new URL(databaseUrl); appUrl.username = role; appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 4 });

    await asTenant(appPool, "tenant-a",
      `INSERT INTO helixis_evidence_sources
       (tenant_id,subject_ref,source_id,source_kind,display_name,source_record_ref,captured_at)
       VALUES ('tenant-a','subject-a','source-a','OTHER','Synthetic source','opaque-source','2026-12-29T08:00:00Z')`);
    await asTenant(appPool, "tenant-a",
      `INSERT INTO helixis_medication_assertions
       (tenant_id,subject_ref,assertion_id,source_id,medication_display,asserted_status,effective_from,recorded_at)
       VALUES ('tenant-a','subject-a','assertion-a','source-a','Synthetic medication','ACTIVE','2026-12-01T00:00:00Z','2026-12-29T08:00:00Z')`);

    const repository = new PostgresClaimProofRepository({
      async transaction(work) {
        const client = await appPool.connect();
        try {
          await client.query("BEGIN");
          const result = await work({ async query(sql, parameters = []) {
            const response = await client.query(sql, parameters);
            return { rows: response.rows };
          } });
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally { client.release(); }
      },
    });
    const claim = {
      id: "claim-a", medication: { display: "Synthetic medication" },
      expectedStatus: "ACTIVE", asOf: "2026-12-29T09:00:00.000Z",
      evidenceAssertionIds: ["assertion-a"],
      coverageRequirements: [{ sourceIds: ["source-a"], scope: "MEDICATION_HISTORY", periodStart: "2026-12-01T00:00:00.000Z", periodEnd: "2026-12-29T00:00:00.000Z" }],
    };
    const proof = {
      claimId: "claim-a", statement: "Synthetic evidence statement", status: "PROVEN",
      evaluatedAt: "2026-12-29T10:00:00.000Z",
      checks: { evidenceComplete: true, provenanceValid: true, temporalContextValid: true, sourceCoverageComplete: true, evidenceFresh: true, assertionsAgree: true, expectedStatusSupported: true },
      evidenceAssertionIds: ["assertion-a"],
      evidenceSources: [{ assertionId: "assertion-a", sourceId: "source-a", sourceKind: "OTHER", sourceDisplayName: "Synthetic source", sourceRecordId: "opaque-source", capturedAt: "2026-12-29T08:00:00.000Z", assertedStatus: "ACTIVE", effectiveFrom: "2026-12-01T00:00:00.000Z", effectiveTo: null, recordedAt: "2026-12-29T08:00:00.000Z" }],
      reasons: ["Synthetic fixture"],
    };
    await repository.append({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-a", claim, proof });

    const readRepository = new PostgresClaimProofReadRepository({
      async transaction(work) {
        const client = await appPool.connect();
        try {
          await client.query("BEGIN");
          const result = await work({ async query(sql, parameters = []) {
            const response = await client.query(sql, parameters);
            return { rows: response.rows };
          } });
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally { client.release(); }
      },
    });
    const stored = await readRepository.get({ tenantId: "tenant-a", subjectRef: "subject-a", proofId: "proof-a" });
    assert.equal(stored.status, "PROVEN");
    assert.deepEqual(stored.evidenceAssertionIds, ["assertion-a"]);
    assert.deepEqual(stored.proof.reasons, ["Synthetic fixture"]);
    const listed = await readRepository.list({ tenantId: "tenant-a", subjectRef: "subject-a", limit: 5 });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].proofId, "proof-a");
    const otherTenantProofs = await readRepository.list({ tenantId: "tenant-b", subjectRef: "subject-a" });
    assert.deepEqual(otherTenantProofs, []);
    const visible = await asTenant(appPool, "tenant-a", "SELECT proof_id, proof_status FROM helixis_claim_proofs");
    assert.deepEqual(visible.rows, [{ proof_id: "proof-a", proof_status: "PROVEN" }]);
    const links = await asTenant(appPool, "tenant-a", "SELECT assertion_id FROM helixis_claim_proof_assertions");
    assert.deepEqual(links.rows, [{ assertion_id: "assertion-a" }]);
    const hidden = await asTenant(appPool, "tenant-b", "SELECT proof_id FROM helixis_claim_proofs");
    assert.equal(hidden.rows.length, 0);

    await assert.rejects(() => repository.append({
      tenantId: "tenant-a", subjectRef: "subject-b", proofId: "proof-cross",
      claim: { ...claim, id: "claim-cross" },
      proof: { ...proof, claimId: "claim-cross" },
    }), /same tenant and subject/);
    await assert.rejects(() => asTenant(appPool, "tenant-a", "UPDATE helixis_claim_proofs SET proof_status='CONFLICTED'"), e => e.code === "42501");
    await assert.rejects(() => asTenant(appPool, "tenant-a", "DELETE FROM helixis_claim_proof_assertions"), e => e.code === "42501");
    await assert.rejects(() => admin.query("UPDATE helixis_claim_proofs SET proof_status='CONFLICTED'"), e => e.code === "P0001" && /append-only/i.test(e.message));
  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS helixis_claim_proof_assertions,helixis_claim_proofs CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS helixis_reject_claim_proof_mutation() CASCADE");
    await admin.query("DROP TABLE IF EXISTS helixis_medication_assertions,helixis_evidence_coverage,helixis_evidence_sources CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS helixis_reject_clinical_evidence_mutation() CASCADE");
    await admin.query(`DROP OWNED BY ${role}`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  }
});
