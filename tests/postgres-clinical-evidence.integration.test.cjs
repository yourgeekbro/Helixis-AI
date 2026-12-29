const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL clinical evidence enforces tenant scope, references, validation, and append-only records", { skip: !databaseUrl }, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 4 });
  const role = "helixis_evidence_" + process.pid;
  const password = randomBytes(24).toString("hex");
  const migration = fs.readFileSync("db/migrations/0002_clinical_evidence.sql", "utf8");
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
    await admin.query(migration);
    await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await admin.query(`GRANT SELECT, INSERT ON helixis_evidence_sources, helixis_medication_assertions, helixis_evidence_coverage TO ${role}`);
    const appUrl = new URL(databaseUrl); appUrl.username = role; appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 4 });

    await asTenant(appPool,"tenant-a",
      `INSERT INTO helixis_evidence_sources
       (tenant_id,subject_ref,source_id,source_kind,display_name,organization_label,source_record_ref,captured_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      ["tenant-a","subject-a","source-a","EHR_MEDICATION_LIST","Synthetic medication list","Synthetic hospital","opaque-source-ref","2026-12-29T10:00:00Z"]);
    await asTenant(appPool,"tenant-a",
      `INSERT INTO helixis_medication_assertions
       (tenant_id,subject_ref,assertion_id,source_id,medication_display,asserted_status,effective_from,recorded_at)
       VALUES ('tenant-a','subject-a','assertion-a','source-a','Synthetic medication','ACTIVE','2026-12-01T00:00:00Z','2026-12-29T10:00:00Z')`);
    await asTenant(appPool,"tenant-a",
      `INSERT INTO helixis_evidence_coverage
       (tenant_id,subject_ref,coverage_id,source_id,scope,period_start,period_end,completeness,queried_at,limitations)
       VALUES ('tenant-a','subject-a','coverage-a','source-a','MEDICATION_HISTORY','2026-01-01T00:00:00Z','2026-12-29T00:00:00Z','PARTIAL','2026-12-29T10:00:00Z','["Older archive unavailable"]'::jsonb)`);

    const visible = await asTenant(appPool,"tenant-a","SELECT assertion_id FROM helixis_medication_assertions");
    assert.deepEqual(visible.rows.map(x=>x.assertion_id),["assertion-a"]);
    const hidden = await asTenant(appPool,"tenant-b","SELECT assertion_id FROM helixis_medication_assertions");
    assert.equal(hidden.rows.length,0);

    await assert.rejects(() => asTenant(appPool,"tenant-b",
      `INSERT INTO helixis_evidence_sources
       (tenant_id,subject_ref,source_id,source_kind,display_name,source_record_ref,captured_at)
       VALUES ('tenant-a','subject-a','cross-tenant','OTHER','Blocked','opaque','2026-12-29T10:00:00Z')`),
      e=>e.code==="42501");
    await assert.rejects(() => asTenant(appPool,"tenant-a",
      `INSERT INTO helixis_medication_assertions
       (tenant_id,subject_ref,assertion_id,source_id,medication_display,asserted_status,effective_from,recorded_at)
       VALUES ('tenant-a','subject-b','wrong-subject','source-a','Synthetic medication','ACTIVE','2026-12-01T00:00:00Z','2026-12-29T10:00:00Z')`),
      e=>e.code==="23503");
    await assert.rejects(() => asTenant(appPool,"tenant-a",
      `INSERT INTO helixis_medication_assertions
       (tenant_id,subject_ref,assertion_id,source_id,medication_display,asserted_status,effective_from,effective_to,recorded_at)
       VALUES ('tenant-a','subject-a','bad-interval','source-a','Synthetic medication','ACTIVE','2026-12-02T00:00:00Z','2026-12-01T00:00:00Z','2026-12-29T10:00:00Z')`),
      e=>e.code==="23514");
    await assert.rejects(() => asTenant(appPool,"tenant-a",
      `INSERT INTO helixis_evidence_coverage
       (tenant_id,subject_ref,coverage_id,source_id,scope,period_start,period_end,completeness,queried_at,limitations)
       VALUES ('tenant-a','subject-a','bad-coverage','source-a','MEDICATION_HISTORY','2026-01-01T00:00:00Z','2026-12-29T00:00:00Z','PARTIAL','2026-12-29T10:00:00Z','[]'::jsonb)`),
      e=>e.code==="23514");

    await assert.rejects(()=>appPool.query("UPDATE helixis_medication_assertions SET asserted_status='STOPPED'"),e=>e.code==="42501");
    await assert.rejects(()=>appPool.query("DELETE FROM helixis_medication_assertions"),e=>e.code==="42501");
    await assert.rejects(()=>appPool.query("TRUNCATE helixis_medication_assertions"),e=>e.code==="42501");
    await assert.rejects(()=>admin.query("UPDATE helixis_medication_assertions SET asserted_status='STOPPED'"),e=>e.code==="P0001" && /append-only/i.test(e.message));
    await assert.rejects(()=>admin.query("DELETE FROM helixis_evidence_sources"),e=>e.code==="P0001" && /append-only/i.test(e.message));
  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS helixis_medication_assertions,helixis_evidence_coverage,helixis_evidence_sources CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS helixis_reject_clinical_evidence_mutation() CASCADE");
    await admin.query(`DROP OWNED BY ${role}`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  }
});
