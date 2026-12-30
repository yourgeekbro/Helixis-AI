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
  };
  try {
    await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
    await admin.query(fs.readFileSync("db/migrations/0005_governance_register_versions.sql", "utf8"));
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.query(`GRANT SELECT, INSERT ON helixis_governance_register_versions TO ${role}`);
    const appUrl = new URL(databaseUrl); appUrl.username = role; appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 4 });
    const repository = new PostgresGovernanceRegisterRepository(transactionDb);
    const actor = { issuer: "https://institution.example", subject: "reviewer-01" };
    const snap = version => ({ registerId: "register-a", profileVersion: "P30-v1",
      decision: "BLOCKED", versionNote: "synthetic test version " + version });
    const first = await repository.append({ tenantId: "tenant-a", registerId: "register-a",
      version: 1, previousVersion: null, idempotencyKey: "request-00000001", actor, snapshot: snap(1) });
    assert.equal(first.status, "APPENDED");
    assert.equal((await repository.append({ tenantId: "tenant-a", registerId: "register-a",
      version: 1, previousVersion: null, idempotencyKey: "request-00000001", actor, snapshot: snap(1) })).status, "ALREADY_RECORDED");
    const second = await repository.append({ tenantId: "tenant-a", registerId: "register-a",
      version: 2, previousVersion: 1, idempotencyKey: "request-00000002", actor, snapshot: snap(2) });
    assert.equal(second.record.version, 2);
    assert.equal((await repository.list({ tenantId: "tenant-a", registerId: "register-a" })).length, 2);
    assert.equal(await repository.get({ tenantId: "tenant-b", registerId: "register-a", version: 1 }), null);
    assert.deepEqual(await repository.list({ tenantId: "tenant-b", registerId: "register-a" }), []);
    await assert.rejects(() => repository.append({ tenantId: "tenant-a", registerId: "register-a",
      version: 3, previousVersion: 1, idempotencyKey: "request-00000003", actor, snapshot: snap(3) }), /sequential/i);
    await assert.rejects(() => repository.append({ tenantId: "tenant-a", registerId: "register-a",
      version: 2, previousVersion: 1, idempotencyKey: "request-00000004", actor, snapshot: snap(2) }), /conflict|idempotency/i);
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
