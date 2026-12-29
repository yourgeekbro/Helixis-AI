const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const { PostgresClaimProofAuditRepository } = require("../.test-dist/lib/server/clinical/postgres-claim-proof-audit-repository.js");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL clinical audit is tenant-isolated, idempotent, and append-only", { skip: !databaseUrl }, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 3 });
  const role = "helixis_audit_" + process.pid;
  const password = randomBytes(24).toString("hex");
  let appPool;
  async function asTenant(tenantId, sql, params = []) {
    const client = await appPool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('helixis.tenant_id', $1, true)", [tenantId]);
      const result = await client.query(sql, params);
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  try {
    await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
    await admin.query(fs.readFileSync("db/migrations/0004_clinical_access_audit.sql", "utf8"));
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.query(`GRANT SELECT, INSERT ON helixis_clinical_access_audit TO ${role}`);
    const appUrl = new URL(databaseUrl); appUrl.username = role; appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 3 });
    const repository = new PostgresClaimProofAuditRepository({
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
        } catch (error) { await client.query("ROLLBACK"); throw error; }
        finally { client.release(); }
      },
    });
    const event = {
      schemaVersion: 1, eventType: "CLINICAL_CLAIM_PROOF_READ",
      occurredAt: "2026-12-29T10:00:00.000Z", requestId: "request-a",
      actor: { issuer: "https://issuer.example", subject: "actor-a" },
      tenantId: "tenant-a", action: "READ_ONE", outcome: "SUCCESS",
    };
    assert.equal(await repository.append(event), "APPENDED");
    assert.equal(await repository.append(event), "ALREADY_RECORDED");
    const denialEvent = {
      ...event, requestId: "request-denied", outcome: "DENIED", reason: "SUBJECT_ACCESS_DENIED",
    };
    assert.equal(await repository.append(denialEvent), "APPENDED");
    const visible = await asTenant("tenant-a", "SELECT request_id, outcome, reason FROM helixis_clinical_access_audit ORDER BY request_id");
    assert.deepEqual(visible.rows, [
      { request_id: "request-a", outcome: "SUCCESS", reason: null },
      { request_id: "request-denied", outcome: "DENIED", reason: "SUBJECT_ACCESS_DENIED" },
    ]);
    const hidden = await asTenant("tenant-b", "SELECT request_id FROM helixis_clinical_access_audit");
    assert.equal(hidden.rows.length, 0);
    await assert.rejects(() => asTenant("tenant-a", "UPDATE helixis_clinical_access_audit SET outcome='FAILURE'"), e => e.code === "42501");
    await assert.rejects(() => asTenant("tenant-a", "DELETE FROM helixis_clinical_access_audit"), e => e.code === "42501");
    await assert.rejects(() => admin.query("UPDATE helixis_clinical_access_audit SET outcome='FAILURE'"), e => e.code === "P0001" && /append-only/i.test(e.message));
    await assert.rejects(() => repository.append({ ...event, requestId: "request-a", outcome: "DENIED", reason: "CAPABILITY_DENIED" }), /different event/);
  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS helixis_clinical_access_audit CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS helixis_reject_clinical_access_audit_mutation() CASCADE");
    await admin.query(`DROP OWNED BY ${role}`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  }
});
