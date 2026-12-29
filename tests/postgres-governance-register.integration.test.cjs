const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const { PostgresGovernanceRegisterRepository } = require("../.test-dist/lib/domain/governance/postgres-governance-register-repository.js");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL governance register versions enforce tenant RLS, idempotency, sequencing, and append-only behavior", { skip: !databaseUrl }, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 4 });
  const role = "helixis_govreg_" + process.pid;
  const password = randomBytes(24).toString("hex");
  let appPool;
  const transactionDb = {
    async transaction(work) {
      async function expectDenied(sql) {
      const client = await appPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('helixis.tenant_id', $1, true)", ["tenant-a"]);
        await assert.rejects(() => client.query(sql), e => e.code === "42501");
        await client.query("ROLLBACK");
      } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
      finally { client.release(); }
    }
    await expectDenied("UPDATE helixis_governance_register_versions SET decision='INSTITUTIONALLY_APPROVED'");
    await expectDenied("DELETE FROM helixis_governance_register_versions");
    await assert.rejects(() => admin.query("UPDATE helixis_governance_register_versions SET decision='INSTITUTIONALLY_APPROVED'"),
      e => e.code === "P0001" && /append-only/i.test(e.message));
  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS helixis_governance_register_versions CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS helixis_reject_governance_register_mutation() CASCADE");
    await admin.query(`DROP OWNED BY ${role}`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  }
});
