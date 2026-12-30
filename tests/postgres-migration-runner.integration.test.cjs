const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Client } = require("pg");
const { PostgresOidcProviderRegistry } = require("../.test-dist/lib/server/auth/postgres-oidc-provider-registry.js");
const { resolveOidcProvider } = require("../.test-dist/lib/server/auth/oidc-provider-registry.js");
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
      assert.equal(ledger.rows.at(-1).migration_id, "0030_oidc_provider_registry.sql");
      assert.equal(new Set(ledger.rows.map((row) => row.migration_id)).size, migrations.length);
      assert.equal(new Set(ledger.rows.map((row) => row.sequence)).size, migrations.length);

      const status = await getMigrationStatus(client, migrations);
      assert.equal(status.appliedCount, migrations.length);
      assert.equal(status.pendingCount, 0);
      assert.ok(status.entries.every((entry) => entry.status === "APPLIED"));

      const verification = await verifyDatabaseSchema(client, migrations);
      assert.deepEqual(verification.verifiedChecks, {
        relations: 10,
        columns: 16,
        triggers: 3,
        hardenedExecutorRoles: 3,
        executorRolePrivilegesAndMemberships: true,
        oidcStorageFormatConstraint: true,
        oidcProviderRegistryRls: true,
        sourceReceiptAuthorizationBinding: true,
        productionActivationBlock: true,
        migrationLedger: migrations.length,
      });
      // P80: exercise the persistent provider registry through a restricted runtime role.
      const providerRole = "helixis_oidc_registry_test_" + process.pid;
      let providerRoleClient;
      try {
        await client.query(
          "CREATE ROLE " + providerRole + " NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS",
        );
        await client.query("GRANT USAGE ON SCHEMA public TO " + providerRole);
        await client.query("GRANT SELECT ON helixis_oidc_provider_registrations TO " + providerRole);

        const now = new Date().toISOString();
        for (const tenantId of ["tenant-p80-a", "tenant-p80-b"]) {
          await client.query(
            "INSERT INTO helixis_organizations " +
            "(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) " +
            "VALUES ($1,$2,'HOSPITAL','PENDING_REVIEW',$3,$4,$5,$5)",
            [tenantId, "Synthetic " + tenantId, "https://issuer.example.test", "owner-" + tenantId, now],
          );
        }

        const columns = [
          "tenant_id", "provider_id", "display_name", "status", "issuer_url", "client_id",
          "redirect_uri", "scopes", "allowed_signing_algorithms",
          "max_authentication_age_seconds", "client_authentication", "client_secret_reference",
        ];
        const enabledValues = [
          "tenant-p80-a", "hospital-a-entra", "Synthetic Hospital A", "ENABLED",
          "https://issuer.example.test/tenant-a", "helixis-client-a",
          "https://helixis.example.test/api/auth/oidc/callback/tenant-p80-a/hospital-a-entra",
          ["openid", "profile", "email"], ["RS256"], 600, "client_secret_basic",
          "env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A",
        ];
        await client.query(
          "INSERT INTO helixis_oidc_provider_registrations (" + columns.join(",") + ") " +
          "VALUES (" + enabledValues.map((_, index) => "$" + (index + 1)).join(",") + ")",
          enabledValues,
        );

        await client.query(
          "INSERT INTO helixis_oidc_provider_registrations (" + columns.join(",") + ") " +
          "VALUES ($1,$2,$3,'DISABLED',$4,$5,$6,$7,$8,$9,$10,$11)",
          [
            "tenant-p80-b", "hospital-a-entra", "Synthetic Hospital B",
            "https://issuer.example.test/tenant-b", "helixis-client-b",
            "https://helixis.example.test/api/auth/oidc/callback/tenant-p80-b/hospital-a-entra",
            ["openid", "profile"], ["RS256"], 600, "client_secret_basic",
            "env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_B",
          ],
        );

        providerRoleClient = new Client({ connectionString: connectionUrl(successDatabase) });
        await providerRoleClient.connect();
        await providerRoleClient.query("SET ROLE " + providerRole);
        const registryDatabase = {
          async query(sql, parameters = []) {
            const result = await providerRoleClient.query(sql, parameters);
            return { rows: result.rows };
          },
          async transaction(work) {
            await providerRoleClient.query("BEGIN");
            try {
              const value = await work({
                async query(sql, parameters = []) {
                  const result = await providerRoleClient.query(sql, parameters);
                  return { rows: result.rows };
                },
              });
              await providerRoleClient.query("COMMIT");
              return value;
            } catch (error) {
              await providerRoleClient.query("ROLLBACK");
              throw error;
            }
          },
        };
        const registry = new PostgresOidcProviderRegistry(registryDatabase);

        const enabled = await resolveOidcProvider(registry, {
          tenantId: "tenant-p80-a", providerId: "hospital-a-entra",
        });
        assert.equal(enabled.ok, true);
        assert.equal(enabled.provider.configuration.issuerUrl, "https://issuer.example.test/tenant-a");
        assert.equal(
          enabled.provider.clientSecretReference,
          "env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_A",
        );

        const disabled = await resolveOidcProvider(registry, {
          tenantId: "tenant-p80-b", providerId: "hospital-a-entra",
        });
        assert.deepEqual(disabled, { ok: false, reason: "PROVIDER_DISABLED" });

        const missing = await resolveOidcProvider(registry, {
          tenantId: "tenant-p80-c", providerId: "hospital-a-entra",
        });
        assert.deepEqual(missing, { ok: false, reason: "PROVIDER_NOT_FOUND" });

        const unscoped = await providerRoleClient.query(
          "SELECT provider_id FROM helixis_oidc_provider_registrations",
        );
        assert.equal(unscoped.rows.length, 0, "forced RLS denies unscoped provider-registry reads");

        await assert.rejects(
          () => providerRoleClient.query(
            "UPDATE helixis_oidc_provider_registrations SET status='DISABLED' " +
            "WHERE tenant_id='tenant-p80-a' AND provider_id='hospital-a-entra'",
          ),
          (error) => error.code === "42501",
        );
        await assert.rejects(
          () => providerRoleClient.query(
            "INSERT INTO helixis_oidc_provider_registrations " +
            "(tenant_id,provider_id,display_name,issuer_url,client_id,redirect_uri) " +
            "VALUES ('tenant-p80-a','forbidden','Forbidden','https://issuer.example.test','client'," +
            "'https://helixis.example.test/api/auth/oidc/callback/tenant-p80-a/forbidden')",
          ),
          (error) => error.code === "42501",
        );
      } finally {
        if (providerRoleClient) await providerRoleClient.end();
        await client.query("DROP OWNED BY " + providerRole).catch(() => {});
        await client.query("DROP ROLE IF EXISTS " + providerRole).catch(() => {});
      }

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
