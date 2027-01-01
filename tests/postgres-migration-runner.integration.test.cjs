const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Client } = require("pg");
const { PostgresOidcProviderRegistry } = require("../.test-dist/lib/server/auth/postgres-oidc-provider-registry.js");
const { resolveOidcProvider } = require("../.test-dist/lib/server/auth/oidc-provider-registry.js");
const { PostgresOidcProviderAdministrationRepository } = require("../.test-dist/lib/server/auth/postgres-oidc-provider-admin-repository.js");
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
  "helixis_organization_directory_executor",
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
      assert.equal(ledger.rows.at(-1).migration_id, migrations.at(-1).id);
      assert.ok(ledger.rows.some(row => row.migration_id === "0037_synthetic_clinical_subject_access.sql"));
      assert.ok(ledger.rows.some(row => row.migration_id === "0038_synthetic_evidence_publications.sql"));
      assert.ok(ledger.rows.some(row => row.migration_id === "0039_synthetic_review_events.sql"));
      assert.ok(ledger.rows.some(row => row.migration_id === "0040_synthetic_import_publications.sql"));
      assert.ok(ledger.rows.some(row => row.migration_id === "0041_synthetic_catalogue_provisioning.sql"));
      assert.ok(ledger.rows.some(row => row.migration_id === "0042_synthetic_catalogue_reviews.sql"));
      assert.ok(ledger.rows.some(row => row.migration_id === "0043_beta_mutation_limits.sql"));
      assert.equal(new Set(ledger.rows.map((row) => row.migration_id)).size, migrations.length);
      assert.equal(new Set(ledger.rows.map((row) => row.sequence)).size, migrations.length);

      const status = await getMigrationStatus(client, migrations);
      assert.equal(status.appliedCount, migrations.length);
      assert.equal(status.pendingCount, 0);
      assert.ok(status.entries.every((entry) => entry.status === "APPLIED"));

      const verification = await verifyDatabaseSchema(client, migrations);
      assert.deepEqual(verification.verifiedChecks, {
        relations: 22,
        columns: 28,
        triggers: 15,
        hardenedExecutorRoles: 4,
        executorRolePrivilegesAndMemberships: true,
        oidcStorageFormatConstraint: true,
        sessionOrganizationDirectory: true,
        syntheticSubjectRls: true,
        betaMutationRls: true,
        oidcProviderRegistryRls: true,
        oidcProviderAdminAudit: true,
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
        // P80 lookup fixtures predate the P81 application-admin lifecycle. Seed
        // these synthetic historical rows through the privileged test connection only.
        await client.query("ALTER TABLE helixis_oidc_provider_registrations DISABLE TRIGGER helixis_oidc_provider_admin_validate");
        await client.query("ALTER TABLE helixis_oidc_provider_registrations DISABLE TRIGGER helixis_oidc_provider_admin_audit");
        try {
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
        } finally {
          await client.query("ALTER TABLE helixis_oidc_provider_registrations ENABLE TRIGGER helixis_oidc_provider_admin_validate");
          await client.query("ALTER TABLE helixis_oidc_provider_registrations ENABLE TRIGGER helixis_oidc_provider_admin_audit");
        }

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

      // P81: exercise tenant-authorized, two-person provider administration
      // using a real non-superuser session so the trigger sees the true actor.
      const adminRole = "helixis_oidc_admin_test_" + process.pid;
      const adminPassword = require("node:crypto").randomBytes(24).toString("hex");
      let adminRoleClient;
      try {
        await client.query("CREATE ROLE " + adminRole +
          " LOGIN PASSWORD '" + adminPassword +
          "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
        await client.query("GRANT USAGE ON SCHEMA public TO " + adminRole);
        await client.query("GRANT SELECT ON helixis_organizations,helixis_organization_memberships," +
          "helixis_organization_roles,helixis_membership_roles TO " + adminRole);
        await client.query("GRANT UPDATE (status) ON helixis_organization_memberships TO " + adminRole);
        await client.query("GRANT SELECT,INSERT ON helixis_oidc_provider_registrations TO " + adminRole);
        await client.query("GRANT UPDATE (display_name,issuer_url,client_id,redirect_uri,scopes," +
          "allowed_signing_algorithms,max_authentication_age_seconds,client_authentication," +
          "client_secret_reference,status,version,updated_at) " +
          "ON helixis_oidc_provider_registrations TO " + adminRole);
        await client.query("GRANT SELECT ON helixis_oidc_provider_registration_events TO " + adminRole);

        const adminTenant = "tenant-p81-admin";
        const adminIssuer = "https://identity.example.test";
        const secondIssuer = "https://identity.example.test";
        const adminNow = new Date().toISOString();
        await client.query(
          "INSERT INTO helixis_organizations " +
          "(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) " +
          "VALUES ($1,'P81 Synthetic Active Organization','HOSPITAL','ACTIVE',$2,'owner-p81',$3,$3)",
          [adminTenant, adminIssuer, adminNow],
        );
        await client.query(
          "INSERT INTO helixis_organization_roles " +
          "(tenant_id,role_id,name,permissions,system_managed,status) " +
          "VALUES ($1,'identity-admin','Identity Provider Administrator'," +
          "ARRAY['organization.identity_providers.manage']::TEXT[],FALSE,'ACTIVE')",
          [adminTenant],
        );
        for (const [membershipId, subject] of [
          ["p81-requester", "requester-subject"], ["p81-approver", "approver-subject"],
        ]) {
          await client.query(
            "INSERT INTO helixis_organization_memberships " +
            "(tenant_id,membership_id,issuer,subject,status,created_at,updated_at) " +
            "VALUES ($1,$2,$3,$4,'ACTIVE',$5,$5)",
            [adminTenant, membershipId, subject === "requester-subject" ? adminIssuer : secondIssuer,
              subject, adminNow],
          );
          await client.query(
            "INSERT INTO helixis_membership_roles (tenant_id,membership_id,role_id) VALUES ($1,$2,'identity-admin')",
            [adminTenant, membershipId],
          );
        }

        const adminUrl = new URL(connectionUrl(successDatabase));
        adminUrl.username = adminRole;
        adminUrl.password = adminPassword;
        adminRoleClient = new Client({ connectionString: adminUrl.toString() });
        await adminRoleClient.connect();
        const adminDatabase = {
          async query(sql, parameters = []) {
            const result = await adminRoleClient.query(sql, parameters);
            return { rows: result.rows };
          },
          async transaction(work) {
            await adminRoleClient.query("BEGIN");
            try {
              const value = await work({
                async query(sql, parameters = []) {
                  const result = await adminRoleClient.query(sql, parameters);
                  return { rows: result.rows };
                },
              });
              await adminRoleClient.query("COMMIT");
              return value;
            } catch (error) {
              await adminRoleClient.query("ROLLBACK");
              throw error;
            }
          },
        };
        const adminRepository = new PostgresOidcProviderAdministrationRepository(adminDatabase);
        await client.query(
          "INSERT INTO helixis_organization_memberships " +
          "(tenant_id,membership_id,issuer,subject,status,created_at,updated_at) " +
          "VALUES ($1,'p81-unprivileged',$2,'unprivileged-subject','ACTIVE',$3,$3)",
          [adminTenant, adminIssuer, adminNow],
        );
        const mfaAuthenticatedAt = new Date().toISOString();
        const requester = {
          tenantId: adminTenant, issuer: adminIssuer, subject: "requester-subject",
          mfaAuthenticatedAt, mfaMethod: "WEBAUTHN",
        };
        const approver = {
          tenantId: adminTenant, issuer: secondIssuer, subject: "approver-subject",
          mfaAuthenticatedAt, mfaMethod: "PASSKEY",
        };
        const provider = {
          providerId: "hospital-p81",
          displayName: "Synthetic P81 Provider",
          configuration: {
            issuerUrl: "https://identity.example.test/p81",
            clientId: "helixis-p81-test",
            redirectUri: "https://helixis.example.test/api/auth/oidc/callback/tenant-p81-admin/hospital-p81",
            scopes: ["openid", "profile"], allowedSigningAlgorithms: ["RS256"],
            maxAuthenticationAgeSeconds: 600,
          },
          clientAuthentication: "client_secret_basic",
          clientSecretReference: "env:HELIXIS_OIDC_PROVIDER_SECRET_P81",
        };
        const rationale = "Synthetic PostgreSQL integration lifecycle validation.";
        const denied = await adminRepository.register({
          actor: { ...requester, subject: "unprivileged-subject" }, provider, rationale,
        });
        assert.deepEqual(denied, { ok: false, reason: "PERMISSION_DENIED" });

        const created = await adminRepository.register({ actor: requester, provider, rationale });
        assert.equal(created.ok, true);
        assert.equal(created.value.provider.status, "DISABLED");
        assert.equal(created.value.provider.version, 1);

        const inventoryWithoutStepUp = await adminRepository.listProviders({
          tenantId: adminTenant, issuer: adminIssuer, subject: "requester-subject",
        });
        assert.equal(inventoryWithoutStepUp.ok, true);
        assert.equal(inventoryWithoutStepUp.value.length, 1);
        assert.equal(inventoryWithoutStepUp.value[0].providerId, provider.providerId);

        const requested = await adminRepository.requestEnable({
          actor: requester, providerId: provider.providerId, expectedVersion: 1, rationale,
        });
        assert.equal(requested.ok, true);
        assert.equal(requested.value.provider.status, "PENDING_APPROVAL");
        assert.equal(requested.value.provider.version, 2);

        const selfApproval = await adminRepository.approveEnable({
          actor: requester, providerId: provider.providerId, expectedVersion: 2, rationale,
        });
        assert.deepEqual(selfApproval, { ok: false, reason: "SELF_APPROVAL_DENIED" });

        const enabled = await adminRepository.approveEnable({
          actor: approver, providerId: provider.providerId, expectedVersion: 2, rationale,
        });
        assert.equal(enabled.ok, true);
        assert.equal(enabled.value.provider.status, "ENABLED");
        assert.equal(enabled.value.provider.version, 3);

        const disabled = await adminRepository.disable({
          actor: requester, providerId: provider.providerId, expectedVersion: 3, rationale,
        });
        assert.equal(disabled.ok, true);
        assert.equal(disabled.value.provider.status, "DISABLED");
        assert.equal(disabled.value.provider.version, 4);

        const rotated = await adminRepository.updateConfiguration({
          actor: requester, providerId: provider.providerId, expectedVersion: 4, rationale,
          provider: { ...provider, clientSecretReference: "env:HELIXIS_OIDC_PROVIDER_SECRET_P81_ROTATED" },
        });
        assert.equal(rotated.ok, true);
        assert.equal(rotated.value.provider.status, "DISABLED");
        assert.equal(rotated.value.provider.version, 5);
        assert.equal(rotated.value.provider.hasClientSecretReference, true);

        // An ordinary config edit omits the write-only secret reference. The server
        // must preserve the existing reference rather than clearing or disclosing it.
        const providerWithoutReference = {
          providerId: provider.providerId,
          displayName: provider.displayName,
          configuration: provider.configuration,
          clientAuthentication: provider.clientAuthentication,
        };
        const metadataEdit = await adminRepository.updateConfiguration({
          actor: requester, providerId: provider.providerId, expectedVersion: 5, rationale,
          provider: { ...providerWithoutReference, displayName: "Synthetic P81 Provider Updated" },
        });
        assert.equal(metadataEdit.ok, true);
        assert.equal(metadataEdit.value.provider.version, 6);
        assert.equal(metadataEdit.value.provider.hasClientSecretReference, true);

        const providers = await adminRepository.listProviders(requester);
        assert.equal(providers.ok, true);
        assert.equal(providers.value[0].hasClientSecretReference, true);
        assert.equal("clientSecretReference" in providers.value[0], false);

        const audit = await adminRepository.listEvents(requester, provider.providerId);
        assert.equal(audit.ok, true);
        assert.deepEqual(audit.value.map((event) => event.eventType), [
          "CONFIGURATION_UPDATED", "SECRET_REFERENCE_ROTATED", "DISABLED",
          "ENABLED", "ENABLE_REQUESTED", "REGISTERED",
        ]);
        assert.ok(audit.value.every((event) => event.actorIssuer && event.actorSubject && event.rationale));

        // SQL-level writes cannot bypass the actor context even with table grants.
        await adminRoleClient.query("BEGIN");
        await adminRoleClient.query(
          "SELECT set_config('helixis.tenant_id',$1,true)", [adminTenant],
        );
        await assert.rejects(
          () => adminRoleClient.query(
            "UPDATE helixis_oidc_provider_registrations SET version=version+1,status='PENDING_APPROVAL' " +
            "WHERE tenant_id=$1 AND provider_id=$2",
            [adminTenant, provider.providerId],
          ),
          /actor context is required/i,
        );
        await adminRoleClient.query("ROLLBACK");
        await assert.rejects(
          () => adminRoleClient.query(
            "UPDATE helixis_oidc_provider_registration_events SET rationale='tampered' " +
            "WHERE tenant_id=$1 AND provider_id=$2",
            [adminTenant, provider.providerId],
          ),
          (error) => error.code === "42501",
        );
      } finally {
        if (adminRoleClient) await adminRoleClient.end();
        await client.query("DROP OWNED BY " + adminRole).catch(() => {});
        await client.query("DROP ROLE IF EXISTS " + adminRole).catch(() => {});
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
