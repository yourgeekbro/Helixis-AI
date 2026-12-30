const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Client } = require("pg");
const {
  acquireMigrationLock,
  applyMigrations,
  assertApplyConfirmation,
  getConnectionTarget,
  getMigrationStatus,
  loadMigrationManifest,
  releaseMigrationLock,
  validateManifest,
  verifyDatabaseSchema,
} = require("../scripts/migrate.cjs");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;
const EXECUTOR_ROLES = [
  "helixis_platform_operator_executor",
  "helixis_platform_operator_recovery_executor",
  "helixis_platform_governance_executor",
];

function quoteIdentifier(value) {
  return '"' + value.replace(/"/g, '""') + '"';
}

async function createDatabase(admin, name) {
  await admin.query("CREATE DATABASE " + quoteIdentifier(name));
}

async function dropDatabase(admin, name) {
  await admin.query("DROP DATABASE IF EXISTS " + quoteIdentifier(name) + " WITH (FORCE)");
}

function connectionUrl(name) {
  const url = new URL(databaseUrl);
  url.pathname = "/" + name;
  return url.toString();
}

async function withClient(url, work) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

test("migration runner validates, serializes and applies the complete PostgreSQL schema atomically", {
  skip: !databaseUrl,
  timeout: 180000,
}, async () => {
  const admin = new Client({ connectionString: databaseUrl });
  const successDatabase = "helixis_migrate_ok_" + process.pid;
  const failureDatabase = "helixis_migrate_fail_" + process.pid;
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "helixis-migrations-"));
  const failureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "helixis-migration-failure-"));
  const ownedDatabases = [];

  try {
    await admin.connect();
    await createDatabase(admin, successDatabase);
    ownedDatabases.push(successDatabase);

    await withClient(connectionUrl(successDatabase), async (client) => {
      const { migrations } = loadMigrationManifest();
      const target = await getConnectionTarget(client);

      assert.throws(
        () => assertApplyConfirmation({
          ...target,
          isSuperuser: false,
          canCreateRoles: false,
        }, target.confirmation, "YES"),
        (error) => error.code === "MIGRATION_ROLE_NOT_PRIVILEGED",
      );

      await assert.rejects(
        () => applyMigrations(client, {
          migrations,
          confirmationTarget: target.confirmation,
          confirmationApply: "NO",
        }),
        (error) => error.code === "MIGRATION_APPLY_NOT_CONFIRMED",
      );
      const beforeConfirmation = await client.query(
        "SELECT to_regclass('public.helixis_schema_migrations') AS ledger",
      );
      assert.equal(beforeConfirmation.rows[0].ledger, null);

      await assert.rejects(
        () => applyMigrations(client, {
          migrations,
          confirmationTarget: "wrong-target",
          confirmationApply: "YES",
        }),
        (error) => error.code === "MIGRATION_TARGET_NOT_CONFIRMED",
      );

      const result = await applyMigrations(client, {
        migrations,
        confirmationTarget: target.confirmation,
        confirmationApply: "YES",
      });
      assert.equal(result.appliedCount, migrations.length);
      assert.equal(result.pendingCount, 0);
      assert.equal(result.appliedNow.length, migrations.length);

      const ledger = await client.query(
        "SELECT migration_id,sequence,checksum_sha256 FROM public.helixis_schema_migrations ORDER BY sequence",
      );
      assert.equal(ledger.rows.length, migrations.length);
      assert.equal(ledger.rows[0].migration_id, "0001_review_decisions.sql");
      assert.equal(ledger.rows.at(-1).migration_id, "0029_enforce_source_receipt_authorization_binding.sql");
      assert.equal(new Set(ledger.rows.map((row) => row.migration_id)).size, migrations.length);
      assert.equal(new Set(ledger.rows.map((row) => row.sequence)).size, migrations.length);

      const status = await getMigrationStatus(client, migrations);
      assert.equal(status.appliedCount, migrations.length);
      assert.equal(status.pendingCount, 0);
      assert.ok(status.entries.every((entry) => entry.status === "APPLIED"));

      const verification = await verifyDatabaseSchema(client, migrations);
      assert.deepEqual(verification.verifiedChecks, {
        relations: 9,
        columns: 8,
        triggers: 3,
        hardenedExecutorRoles: 3,
        executorRolePrivilegesAndMemberships: true,
        oidcStorageFormatConstraint: true,
        sourceReceiptAuthorizationBinding: true,
        productionActivationBlock: true,
        migrationLedger: migrations.length,
      });
      const verifyOutput = execFileSync(
        process.execPath,
        ["scripts/migrate.cjs", "verify"],
        {
          cwd: path.resolve(__dirname, ".."),
          encoding: "utf8",
          env: {
            ...process.env,
            HELIXIS_MIGRATION_DATABASE_URL: connectionUrl(successDatabase),
          },
        },
      );
      assert.match(verifyOutput, /Schema verification: PASSED/);

      const secondRun = await applyMigrations(client, {
        migrations,
        confirmationTarget: target.confirmation,
        confirmationApply: "YES",
      });
      assert.deepEqual(secondRun.appliedNow, []);
      assert.equal(secondRun.history.length, migrations.length);

      const oidcColumns = await client.query(
        "SELECT column_name FROM information_schema.columns " +
        "WHERE table_schema='public' AND table_name='helixis_oidc_authorization_transactions'",
      );
      const columnNames = new Set(oidcColumns.rows.map((row) => row.column_name));
      for (const name of [
        "state_digest", "nonce_digest", "sealed_transaction", "redirect_uri",
        "encryption_key_id", "encryption_nonce", "encryption_auth_tag", "encrypted_payload",
      ]) assert.ok(columnNames.has(name), "missing OIDC compatibility column " + name);

      const requiredRelations = await client.query(
        "SELECT to_regclass('public.helixis_web_sessions') AS sessions, " +
        "to_regclass('public.helixis_source_receipts') AS receipts, " +
        "to_regclass('public.helixis_import_events') AS import_events, " +
        "to_regclass('public.helixis_platform_governance_alert_resolutions') AS alert_resolutions",
      );
      assert.ok(requiredRelations.rows[0].sessions);
      assert.ok(requiredRelations.rows[0].receipts);
      assert.ok(requiredRelations.rows[0].import_events);
      assert.ok(requiredRelations.rows[0].alert_resolutions);

      const executorState = await client.query(
        "SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit," +
        "rolreplication,rolbypassrls,rolconfig FROM pg_roles WHERE rolname = ANY($1::text[])",
        [EXECUTOR_ROLES],
      );
      assert.equal(executorState.rows.length, EXECUTOR_ROLES.length);
      for (const role of executorState.rows) {
        assert.equal(role.rolcanlogin, false, role.rolname);
        assert.equal(role.rolsuper, false, role.rolname);
        assert.equal(role.rolcreatedb, false, role.rolname);
        assert.equal(role.rolcreaterole, false, role.rolname);
        assert.equal(role.rolinherit, false, role.rolname);
        assert.equal(role.rolreplication, false, role.rolname);
        assert.equal(role.rolbypassrls, false, role.rolname);
        assert.equal(role.rolconfig, null, role.rolname);
      }

      const receiptValidator = await client.query(
        "SELECT pg_get_functiondef('public.helixis_validate_source_receipt()'::regprocedure) AS definition",
      );
      assert.match(receiptValidator.rows[0].definition, /artifact_digest/i);
      assert.match(receiptValidator.rows[0].definition, /institution-authorization-event:/);
      assert.match(receiptValidator.rows[0].definition, /REGISTERED.*ACTIVE/s);

      const lockClient = new Client({ connectionString: connectionUrl(successDatabase) });
      await lockClient.connect();
      try {
        await acquireMigrationLock(client);
        let secondLockAcquired = false;
        const secondLock = acquireMigrationLock(lockClient).then(() => {
          secondLockAcquired = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 75));
        assert.equal(secondLockAcquired, false, "the second runner must wait for the advisory lock");
        await releaseMigrationLock(client);
        await secondLock;
        assert.equal(secondLockAcquired, true);
        await releaseMigrationLock(lockClient);
      } finally {
        await lockClient.end();
      }

      const realMigrationRoot = path.resolve(__dirname, "..");
      fs.cpSync(path.join(realMigrationRoot, "db", "migrations"), path.join(tempRoot, "db", "migrations"), {
        recursive: true,
      });
      fs.appendFileSync(
        path.join(tempRoot, "db", "migrations", "0001_review_decisions.sql"),
        "\n-- intentional checksum-drift fixture\n",
      );
      const drifted = loadMigrationManifest(tempRoot);
      await assert.rejects(
        () => getMigrationStatus(client, drifted.migrations),
        (error) => error.code === "MIGRATION_CHECKSUM_DRIFT" &&
          /0001_review_decisions\.sql/.test(error.message),
      );

      const manifestDocument = JSON.parse(fs.readFileSync(
        path.join(realMigrationRoot, "db", "migrations", "manifest.json"), "utf8",
      ));
      manifestDocument.migrations[0].dependsOn.push("missing_migration.sql");
      assert.throws(
        () => validateManifest(
          manifestDocument,
          fs.readdirSync(path.join(realMigrationRoot, "db", "migrations"))
            .filter((name) => name.endsWith(".sql")),
        ),
        (error) => error.code === "MIGRATION_DEPENDENCY_MISSING",
      );
    });

    await createDatabase(admin, failureDatabase);
    ownedDatabases.push(failureDatabase);

    const failureMigrationsRoot = path.join(failureRoot, "db", "migrations");
    fs.mkdirSync(failureMigrationsRoot, { recursive: true });
    fs.writeFileSync(
      path.join(failureMigrationsRoot, "0001_create_first_table.sql"),
      "CREATE TABLE public.migration_runner_first_ok (id INTEGER PRIMARY KEY);\n",
    );
    fs.writeFileSync(
      path.join(failureMigrationsRoot, "0002_fail_after_ddl.sql"),
      "CREATE TABLE public.migration_runner_rolled_back (id INTEGER);\nSELECT 1 / 0;\n",
    );
    fs.writeFileSync(
      path.join(failureMigrationsRoot, "manifest.json"),
      JSON.stringify({
        manifestVersion: 1,
        identity: "full-filename",
        ordering: "sequence",
        legacyDuplicatePrefixes: {},
        migrations: [
          { id: "0001_create_first_table.sql", filename: "0001_create_first_table.sql", sequence: 1, dependsOn: [] },
          { id: "0002_fail_after_ddl.sql", filename: "0002_fail_after_ddl.sql", sequence: 2, dependsOn: ["0001_create_first_table.sql"] },
        ],
      }, null, 2) + "\n",
    );

    await withClient(connectionUrl(failureDatabase), async (client) => {
      const { migrations } = loadMigrationManifest(failureRoot);
      const target = await getConnectionTarget(client);
      await assert.rejects(
        () => applyMigrations(client, {
          migrations,
          confirmationTarget: target.confirmation,
          confirmationApply: "YES",
        }),
        (error) => error.code === "MIGRATION_APPLY_FAILED" &&
          error.migrationId === "0002_fail_after_ddl.sql",
      );

      const tables = await client.query(
        "SELECT to_regclass('public.migration_runner_first_ok') AS first_table, " +
        "to_regclass('public.migration_runner_rolled_back') AS rolled_back_table",
      );
      assert.ok(tables.rows[0].first_table);
      assert.equal(tables.rows[0].rolled_back_table, null);

      const history = await client.query(
        "SELECT migration_id,sequence FROM public.helixis_schema_migrations ORDER BY sequence",
      );
      assert.deepEqual(history.rows.map((row) => [row.migration_id, row.sequence]), [
        ["0001_create_first_table.sql", 1],
      ]);
      await assert.rejects(
        () => verifyDatabaseSchema(client, migrations),
        (error) => error.code === "MIGRATION_PENDING",
      );
    });
  } finally {
    for (const name of ownedDatabases.reverse()) {
      await dropDatabase(admin, name).catch(() => {});
    }
    for (const role of EXECUTOR_ROLES) {
      await admin.query("DROP OWNED BY " + role).catch(() => {});
      await admin.query("DROP ROLE IF EXISTS " + role).catch(() => {});
    }
    await admin.end();
    fs.rmSync(tempRoot, { recursive: true, force: true });
    fs.rmSync(failureRoot, { recursive: true, force: true });
  }
});
