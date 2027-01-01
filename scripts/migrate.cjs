#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Client } = require("pg");

const REPOSITORY_ROOT = path.resolve(__dirname, "..");
const LEDGER_TABLE = "public.helixis_schema_migrations";
const ADVISORY_LOCK_NAME = "helixis:database-migration-runner:v1";

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function sha256(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function validateManifest(document, sqlFileNames) {
  if (!document || document.manifestVersion !== 1 ||
      document.identity !== "full-filename" ||
      document.ordering !== "sequence" ||
      !Array.isArray(document.migrations) || document.migrations.length === 0) {
    fail("MIGRATION_MANIFEST_INVALID", "Migration manifest header or migrations array is invalid.");
  }

  const names = new Set();
  const ids = new Set();
  const sequences = new Set();
  let expectedSequence = 1;

  for (const entry of document.migrations) {
    if (!entry || typeof entry.id !== "string" || typeof entry.filename !== "string" ||
        entry.id !== entry.filename || !/^\d{4}_[a-z0-9_]+\.sql$/.test(entry.filename) ||
        !Number.isInteger(entry.sequence) || entry.sequence !== expectedSequence ||
        !Array.isArray(entry.dependsOn)) {
      fail("MIGRATION_MANIFEST_INVALID", "Each migration requires a unique full-filename identity and contiguous sequence.");
    }
    if (names.has(entry.filename) || ids.has(entry.id) || sequences.has(entry.sequence)) {
      fail("MIGRATION_MANIFEST_DUPLICATE", "Duplicate migration identity, filename or sequence: " + entry.filename);
    }
    names.add(entry.filename);
    ids.add(entry.id);
    sequences.add(entry.sequence);
    expectedSequence += 1;
  }

  const actualFiles = [...sqlFileNames].sort();
  const manifestFiles = [...names].sort();
  if (JSON.stringify(actualFiles) !== JSON.stringify(manifestFiles)) {
    const missing = manifestFiles.filter((name) => !actualFiles.includes(name));
    const unlisted = actualFiles.filter((name) => !manifestFiles.includes(name));
    fail("MIGRATION_MANIFEST_FILESET_MISMATCH",
      "Manifest/file inventory mismatch. Missing: " + missing.join(", ") +
      "; unlisted: " + unlisted.join(", "));
  }

  const prefixGroups = new Map();
  for (const name of manifestFiles) {
    const prefix = name.slice(0, 4);
    const group = prefixGroups.get(prefix) ?? [];
    group.push(name);
    prefixGroups.set(prefix, group);
  }
  const observedCollisions = {};
  for (const [prefix, group] of prefixGroups.entries()) {
    if (group.length > 1) observedCollisions[prefix] = group.sort();
  }
  const allowedCollisions = document.legacyDuplicatePrefixes ?? {};
  const normalize = (value) => Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, files]) => [key, [...files].sort()]),
  );
  if (JSON.stringify(normalize(observedCollisions)) !== JSON.stringify(normalize(allowedCollisions))) {
    fail("MIGRATION_PREFIX_COLLISION",
      "Numeric migration-prefix collisions differ from the explicitly allowed legacy exceptions.");
  }

  const byId = new Map(document.migrations.map((entry) => [entry.id, entry]));
  for (const entry of document.migrations) {
    const seenDependencies = new Set();
    for (const dependency of entry.dependsOn) {
      if (typeof dependency !== "string" || !byId.has(dependency)) {
        fail("MIGRATION_DEPENDENCY_MISSING",
          "Migration " + entry.id + " declares missing dependency " + String(dependency));
      }
      if (dependency === entry.id || seenDependencies.has(dependency)) {
        fail("MIGRATION_DEPENDENCY_INVALID",
          "Migration " + entry.id + " has a self or duplicate dependency.");
      }
      seenDependencies.add(dependency);
      if (byId.get(dependency).sequence >= entry.sequence) {
        fail("MIGRATION_DEPENDENCY_ORDER_INVALID",
          "Dependency " + dependency + " must precede " + entry.id + " in the manifest.");
      }
    }
  }

  return document.migrations;
}

function loadMigrationManifest(repositoryRoot = REPOSITORY_ROOT) {
  const migrationsRoot = path.join(repositoryRoot, "db", "migrations");
  const manifestPath = path.join(migrationsRoot, "manifest.json");
  const document = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const sqlFileNames = fs.readdirSync(migrationsRoot)
    .filter((name) => name.endsWith(".sql"));
  const manifestEntries = validateManifest(document, sqlFileNames);

  const migrations = manifestEntries.map((entry) => {
    const filePath = path.join(migrationsRoot, entry.filename);
    const content = fs.readFileSync(filePath, "utf8");
    if (!content.trim()) {
      fail("MIGRATION_FILE_EMPTY", "Migration file is empty: " + entry.filename);
    }
    if (/(?:^|\n)\s*(?:BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PREPARE\s+TRANSACTION)\s*;/im.test(content)) {
      fail("MIGRATION_TRANSACTION_CONTROL",
        "Migration " + entry.filename + " contains transaction control; the runner owns transaction boundaries.");
    }
    return {
      id: entry.id,
      filename: entry.filename,
      sequence: entry.sequence,
      dependsOn: [...entry.dependsOn],
      checksum: sha256(content),
      sql: content,
    };
  });

  return { document, migrations, migrationsRoot };
}

async function getConnectionTarget(client) {
  const result = await client.query(
    "SELECT current_database() AS database_name, current_user AS executing_role, " +
    "inet_server_addr()::text AS server_address, inet_server_port() AS server_port, " +
    "pg_is_in_recovery() AS is_standby, " +
    "(SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS is_superuser, " +
    "(SELECT rolcreaterole FROM pg_roles WHERE rolname=current_user) AS can_create_roles",
  );
  const row = result.rows[0];
  const host = row.server_address ?? "local-socket";
  const port = row.server_port === null ? "local" : String(row.server_port);
  return {
    databaseName: row.database_name,
    executingRole: row.executing_role,
    isStandby: row.is_standby,
    isSuperuser: row.is_superuser,
    canCreateRoles: row.can_create_roles,
    serverAddress: host,
    serverPort: port,
    confirmation: row.database_name + "@" + host + ":" + port + "#role=" + row.executing_role,
  };
}

async function acquireMigrationLock(client) {
  await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [ADVISORY_LOCK_NAME]);
}

async function releaseMigrationLock(client) {
  await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [ADVISORY_LOCK_NAME]);
}

async function ensureLedger(client) {
  await client.query("BEGIN");
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${LEDGER_TABLE} (
        migration_id TEXT PRIMARY KEY CHECK (length(trim(migration_id)) BETWEEN 1 AND 255),
        sequence INTEGER NOT NULL UNIQUE CHECK (sequence > 0),
        checksum_sha256 TEXT NOT NULL CHECK (checksum_sha256 ~ '^[a-f0-9]{64}$'),
        applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        applied_by TEXT NOT NULL DEFAULT current_user,
        target_confirmation TEXT NOT NULL CHECK (length(trim(target_confirmation)) BETWEEN 1 AND 512)
      )`,
    );
    await client.query("REVOKE ALL ON TABLE " + LEDGER_TABLE + " FROM PUBLIC");
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  }
}

async function readLedger(client) {
  const exists = await client.query("SELECT to_regclass($1) AS ledger", [LEDGER_TABLE]);
  if (!exists.rows[0].ledger) return [];
  const result = await client.query(
    "SELECT migration_id,sequence,checksum_sha256,applied_at,applied_by,target_confirmation " +
    "FROM " + LEDGER_TABLE + " ORDER BY sequence",
  );
  return result.rows;
}

function validateHistory(migrations, history) {
  if (history.length > migrations.length) {
    fail("MIGRATION_LEDGER_UNKNOWN", "Migration ledger contains more entries than the current manifest.");
  }
  const applied = new Set();
  for (let index = 0; index < history.length; index += 1) {
    const row = history[index];
    const migration = migrations[index];
    if (!migration || row.migration_id !== migration.id || Number(row.sequence) !== migration.sequence) {
      fail("MIGRATION_LEDGER_ORDER_INVALID",
        "Migration ledger is not a contiguous prefix of the current manifest at sequence " + (index + 1) + ".");
    }
    if (row.checksum_sha256 !== migration.checksum) {
      fail("MIGRATION_CHECKSUM_DRIFT",
        "Applied migration checksum differs from the current file: " + migration.filename);
    }
    for (const dependency of migration.dependsOn) {
      if (!applied.has(dependency)) {
        fail("MIGRATION_LEDGER_DEPENDENCY_MISSING",
          "Applied migration " + migration.id + " is missing dependency " + dependency + " in the ledger.");
      }
    }
    applied.add(migration.id);
  }
  return applied;
}

async function getMigrationStatus(client, migrations) {
  const history = await readLedger(client);
  const applied = validateHistory(migrations, history);
  return {
    history,
    appliedCount: applied.size,
    pendingCount: migrations.length - applied.size,
    entries: migrations.map((migration) => ({
      ...migration,
      status: applied.has(migration.id) ? "APPLIED" : "PENDING",
    })),
  };
}

function assertApplyConfirmation(target, confirmationTarget, confirmationApply) {
  if (confirmationApply !== "YES") {
    fail("MIGRATION_APPLY_NOT_CONFIRMED",
      "Applying migrations requires HELIXIS_MIGRATION_CONFIRM_APPLY=YES.");
  }
  if (!confirmationTarget || confirmationTarget !== target.confirmation) {
    fail("MIGRATION_TARGET_NOT_CONFIRMED",
      "Target confirmation mismatch. Set HELIXIS_MIGRATION_CONFIRM_TARGET to: " + target.confirmation);
  }
  if (target.isStandby) {
    fail("MIGRATION_TARGET_IS_STANDBY", "Refusing to apply migrations to a PostgreSQL standby.");
  }
  if (!target.isSuperuser) {
    fail("MIGRATION_ROLE_NOT_PRIVILEGED",
      "The current migration set transfers SECURITY DEFINER function ownership and hardens global roles; apply requires a separately approved PostgreSQL superuser migration identity.");
  }
}

async function applyMigrations(client, options) {
  const migrations = options.migrations;
  if (!Array.isArray(migrations) || !migrations.length) {
    fail("MIGRATION_MANIFEST_INVALID", "No validated migrations were supplied.");
  }
  const target = await getConnectionTarget(client);
  assertApplyConfirmation(
    target,
    options.confirmationTarget,
    options.confirmationApply,
  );

  await acquireMigrationLock(client);
  const appliedNow = [];
  try {
    await ensureLedger(client);
    const initialHistory = await readLedger(client);
    const applied = validateHistory(migrations, initialHistory);

    for (const migration of migrations) {
      if (applied.has(migration.id)) continue;
      for (const dependency of migration.dependsOn) {
        if (!applied.has(dependency)) {
          fail("MIGRATION_DEPENDENCY_NOT_APPLIED",
            "Cannot apply " + migration.id + " before dependency " + dependency + ".");
        }
      }

      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO " + LEDGER_TABLE +
          " (migration_id,sequence,checksum_sha256,target_confirmation) VALUES ($1,$2,$3,$4)",
          [migration.id, migration.sequence, migration.checksum, target.confirmation],
        );
        await client.query("COMMIT");
        applied.add(migration.id);
        appliedNow.push(migration.id);
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch {}
        const wrapped = new Error(
          "Migration " + migration.id + " failed; its transaction was rolled back: " + error.message,
          { cause: error },
        );
        wrapped.code = "MIGRATION_APPLY_FAILED";
        wrapped.migrationId = migration.id;
        throw wrapped;
      }
    }

    const status = await getMigrationStatus(client, migrations);
    return { target, appliedNow, ...status };
  } finally {
    await releaseMigrationLock(client);
  }
}

async function verifyDatabaseSchema(client, migrations) {
  const status = await getMigrationStatus(client, migrations);
  if (status.pendingCount !== 0) {
    fail("MIGRATION_PENDING",
      "Schema verification requires every manifest migration to be applied; pending: " +
      status.entries.filter((entry) => entry.status === "PENDING").map((entry) => entry.filename).join(", "));
  }

  const requiredRelations = [
    "helixis_schema_migrations",
    "helixis_oidc_authorization_transactions",
    "helixis_web_sessions",
    "helixis_organizations",
    "helixis_oidc_provider_registrations",
    "helixis_oidc_provider_registration_events",
    "helixis_platform_governance_alert_resolutions",
    "helixis_integration_registrations",
    "helixis_institution_connection_authorizations",
    "helixis_source_receipts",
    "helixis_import_events",
    "helixis_synthetic_clinical_subjects",
    "helixis_synthetic_clinical_subject_grants",
    "helixis_synthetic_evidence_publications",
    "helixis_synthetic_review_events",
    "helixis_synthetic_import_publications",
    "helixis_synthetic_catalogue_publications",
    "helixis_synthetic_catalogue_proof_links",
    "helixis_synthetic_catalogue_grant_events",
    "helixis_synthetic_catalogue_review_events",
    "helixis_beta_mutation_limits",
    "helixis_beta_onboarding_keys",
  ];
  const relationResult = await client.query(
    "SELECT expected.name, to_regclass('public.' || quote_ident(expected.name))::text AS relation " +
    "FROM unnest($1::text[]) AS expected(name)",
    [requiredRelations],
  );
  const missingRelations = relationResult.rows
    .filter((row) => row.relation === null)
    .map((row) => row.name);
  if (missingRelations.length) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "Required relations are missing: " + missingRelations.join(", "));
  }

  const requiredColumns = [
    ["helixis_oidc_authorization_transactions", "state_digest"],
    ["helixis_oidc_authorization_transactions", "nonce_digest"],
    ["helixis_oidc_authorization_transactions", "sealed_transaction"],
    ["helixis_oidc_authorization_transactions", "redirect_uri"],
    ["helixis_oidc_authorization_transactions", "encryption_key_id"],
    ["helixis_oidc_authorization_transactions", "encrypted_payload"],
    ["helixis_oidc_provider_registrations", "tenant_id"],
    ["helixis_oidc_provider_registrations", "provider_id"],
    ["helixis_oidc_provider_registrations", "issuer_url"],
    ["helixis_oidc_provider_registrations", "client_id"],
    ["helixis_oidc_provider_registrations", "redirect_uri"],
    ["helixis_oidc_provider_registrations", "client_authentication"],
    ["helixis_oidc_provider_registrations", "client_secret_reference"],
    ["helixis_oidc_provider_registrations", "status"],
    ["helixis_oidc_provider_registrations", "version"],
    ["helixis_oidc_provider_registration_events", "event_id"],
    ["helixis_oidc_provider_registration_events", "tenant_id"],
    ["helixis_oidc_provider_registration_events", "provider_id"],
    ["helixis_oidc_provider_registration_events", "provider_version"],
    ["helixis_oidc_provider_registration_events", "event_type"],
    ["helixis_oidc_provider_registration_events", "actor_membership_id"],
    ["helixis_oidc_provider_registration_events", "actor_issuer"],
    ["helixis_oidc_provider_registration_events", "actor_subject"],
    ["helixis_oidc_provider_registration_events", "occurred_at"],
    ["helixis_oidc_provider_registration_events", "rationale"],
    ["helixis_oidc_provider_registration_events", "configuration_snapshot"],
    ["helixis_source_receipts", "artifact_digest"],
    ["helixis_source_receipts", "connection_authorization_id"],
  ];
  const columnsResult = await client.query(
    "SELECT table_name,column_name FROM information_schema.columns " +
    "WHERE table_schema='public' AND (table_name,column_name) IN " +
    "(SELECT * FROM unnest($1::text[],$2::text[]))",
    [requiredColumns.map((item) => item[0]), requiredColumns.map((item) => item[1])],
  );
  const actualColumns = new Set(
    columnsResult.rows.map((row) => row.table_name + "." + row.column_name),
  );
  const missingColumns = requiredColumns
    .filter(([tableName, columnName]) => !actualColumns.has(tableName + "." + columnName))
    .map(([tableName, columnName]) => tableName + "." + columnName);
  if (missingColumns.length) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "Required columns are missing: " + missingColumns.join(", "));
  }

  const providerRegistryRls = await client.query(
    "SELECT c.relrowsecurity, c.relforcerowsecurity " +
    "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace " +
    "WHERE n.nspname='public' AND c.relname='helixis_oidc_provider_registrations'",
  );
  if (providerRegistryRls.rows.length !== 1 ||
      !providerRegistryRls.rows[0].relrowsecurity ||
      !providerRegistryRls.rows[0].relforcerowsecurity) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "OIDC provider registry must enforce row-level security.");
  }

  const oidcProviderAdminRls = await client.query(
    "SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity " +
    "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace " +
    "WHERE n.nspname='public' AND c.relname = ANY($1::text[])",
    [["helixis_oidc_provider_registrations","helixis_oidc_provider_registration_events"]],
  );
  if (oidcProviderAdminRls.rows.length !== 2 || oidcProviderAdminRls.rows.some((row) =>
    !row.relrowsecurity || !row.relforcerowsecurity)) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "OIDC provider registry and its administration event ledger must enforce row-level security.");
  }

  const requiredTriggers = [
    ["helixis_integration_lifecycle_events", "helixis_integration_lifecycle_validate"],
    ["helixis_institution_connection_authorization_events", "helixis_institution_connection_authorization_event_validate"],
    ["helixis_source_receipts", "helixis_source_receipt_validate"],
    ["helixis_oidc_provider_registrations", "helixis_oidc_provider_admin_validate"],
    ["helixis_oidc_provider_registrations", "helixis_oidc_provider_admin_audit"],
    ["helixis_oidc_provider_registration_events", "helixis_oidc_provider_admin_events_immutable"],
    ["helixis_synthetic_evidence_publications", "helixis_synthetic_publication_immutable"],
    ["helixis_synthetic_review_events", "helixis_synthetic_review_immutable"],
    ["helixis_synthetic_import_publications", "helixis_synthetic_import_immutable"],
    ["helixis_synthetic_import_publications", "helixis_synthetic_import_validate"],
    ["helixis_synthetic_catalogue_publications", "helixis_synthetic_catalogue_immutable"],
    ["helixis_synthetic_catalogue_proof_links", "helixis_synthetic_catalogue_immutable"],
    ["helixis_synthetic_catalogue_grant_events", "helixis_synthetic_catalogue_immutable"],
    ["helixis_synthetic_catalogue_review_events", "helixis_synthetic_catalogue_review_immutable"],
    ["helixis_beta_onboarding_keys","helixis_beta_onboarding_key_immutable"],
  ];
  const triggerResult = await client.query(
    "SELECT c.relname AS table_name, t.tgname AS trigger_name, t.tgenabled " +
    "FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid " +
    "JOIN pg_namespace n ON n.oid=c.relnamespace " +
    "WHERE n.nspname='public' AND NOT t.tgisinternal AND " +
    "(c.relname,t.tgname) IN (SELECT * FROM unnest($1::text[],$2::text[]))",
    [requiredTriggers.map((item) => item[0]), requiredTriggers.map((item) => item[1])],
  );
  const activeTriggers = new Set(
    triggerResult.rows
      .filter((row) => row.tgenabled !== "D")
      .map((row) => row.table_name + "." + row.trigger_name),
  );
  const missingTriggers = requiredTriggers
    .filter(([tableName, triggerName]) => !activeTriggers.has(tableName + "." + triggerName))
    .map(([tableName, triggerName]) => tableName + "." + triggerName);
  if (missingTriggers.length) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "Required validation triggers are missing or disabled: " + missingTriggers.join(", "));
  }

  const executorRoles = [
    "helixis_platform_operator_executor",
    "helixis_platform_operator_recovery_executor",
    "helixis_platform_governance_executor",
    "helixis_organization_directory_executor",
  ];
  const roleResult = await client.query(
    "SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit," +
    "rolreplication,rolbypassrls,rolconfig " +
    "FROM pg_roles WHERE rolname = ANY($1::text[])",
    [executorRoles],
  );
  const roleByName = new Map(roleResult.rows.map((row) => [row.rolname, row]));
  const unsafeRoles = executorRoles.filter((name) => {
    const row = roleByName.get(name);
    return !row || row.rolcanlogin || row.rolsuper || row.rolcreatedb ||
      row.rolcreaterole || row.rolinherit || row.rolreplication ||
      row.rolbypassrls || row.rolconfig !== null;
  });
  if (unsafeRoles.length) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "Platform executor roles are missing or retain unsafe attributes: " + unsafeRoles.join(", "));
  }

  const sourceReceiptFunction = await client.query(
    "SELECT pg_get_functiondef('public.helixis_validate_source_receipt()'::regprocedure) AS definition",
  );
  const sourceReceiptDefinition = sourceReceiptFunction.rows[0]?.definition ?? "";
  if (!/artifact_digest/i.test(sourceReceiptDefinition) ||
      !/IS DISTINCT FROM/i.test(sourceReceiptDefinition) ||
      !/institution-authorization-event:/i.test(sourceReceiptDefinition) ||
      !/REGISTERED[\s\S]*ACTIVE/i.test(sourceReceiptDefinition)) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "Source receipt validator does not contain the required artifact, lifecycle and advisory-lock checks.");
  }

  const registrationFunction = await client.query(
    "SELECT pg_get_functiondef('public.helixis_validate_integration_lifecycle_event()'::regprocedure) AS definition",
  );
  if (!/production activation blocked pending P74-P78 operational gates/i.test(
    registrationFunction.rows[0]?.definition ?? "",
  )) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "The P73 production activation/resumption database safeguard is missing.");
  }

  const privilegeResult = await client.query(
    "SELECT r.rolname, " +
    "has_database_privilege(r.oid,current_database(),'CREATE') AS database_create, " +
    "EXISTS (SELECT 1 FROM pg_namespace n " +
    "WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema' " +
    "AND has_schema_privilege(r.oid,n.oid,'CREATE')) AS schema_create " +
    "FROM pg_roles r WHERE r.rolname = ANY($1::text[])",
    [executorRoles],
  );
  if (privilegeResult.rows.some((row) => row.database_create || row.schema_create)) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "A platform executor role retains database or schema CREATE privilege.");
  }

  const membershipResult = await client.query(
    "SELECT granted.rolname AS granted_role, member.rolname AS member_role " +
    "FROM pg_auth_members am " +
    "JOIN pg_roles granted ON granted.oid=am.roleid " +
    "JOIN pg_roles member ON member.oid=am.member " +
    "WHERE granted.rolname = ANY($1::text[]) OR member.rolname = ANY($1::text[])",
    [executorRoles],
  );
  if (membershipResult.rows.length) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "Platform executor roles retain unexpected memberships.");
  }

  const directoryFunction = await client.query(
    "SELECT p.prosecdef,p.proconfig,r.rolname," +
    "NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a " +
    "WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS private " +
    "FROM pg_proc p JOIN pg_roles r ON p.proowner=r.oid " +
    "WHERE p.oid=to_regprocedure('public.helixis_list_session_organizations(uuid,text)')",
  );
  const directory = directoryFunction.rows[0];
  if (!directory?.prosecdef || !directory.private ||
      directory.rolname !== "helixis_organization_directory_executor" ||
      !directory.proconfig?.includes("search_path=pg_catalog, pg_temp")) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED", "Session organization directory execution boundary is missing or unsafe.");
  }

  const syntheticRls = await client.query(
    "SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity," +
    "EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname=CASE " +
    "WHEN c.relname='helixis_synthetic_clinical_subjects' THEN 'helixis_synthetic_subject_tenant' " +
    "WHEN c.relname='helixis_synthetic_evidence_publications' THEN 'helixis_synthetic_publication_tenant' " +
    "WHEN c.relname='helixis_synthetic_review_events' THEN 'helixis_synthetic_review_tenant' " +
    "WHEN c.relname='helixis_synthetic_import_publications' THEN 'helixis_synthetic_import_tenant' " +
    "WHEN c.relname IN ('helixis_synthetic_catalogue_publications','helixis_synthetic_catalogue_proof_links','helixis_synthetic_catalogue_grant_events') THEN 'helixis_synthetic_catalogue_tenant' " +
    "WHEN c.relname='helixis_synthetic_catalogue_review_events' THEN 'helixis_synthetic_catalogue_review_tenant' " +
    "ELSE 'helixis_synthetic_subject_grant_tenant' END) AS tenant_policy " +
    "FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid " +
    "WHERE n.nspname='public' AND c.relname=ANY($1::text[])",
    [["helixis_synthetic_clinical_subjects","helixis_synthetic_clinical_subject_grants","helixis_synthetic_evidence_publications","helixis_synthetic_review_events","helixis_synthetic_import_publications","helixis_synthetic_catalogue_publications","helixis_synthetic_catalogue_proof_links","helixis_synthetic_catalogue_grant_events","helixis_synthetic_catalogue_review_events"]],
  );
  if (syntheticRls.rows.length !== 9 || syntheticRls.rows.some(row =>
    !row.relrowsecurity || !row.relforcerowsecurity || !row.tenant_policy)) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED", "Synthetic subject and grant tables must enforce tenant RLS.");
  }

  const betaRls=await client.query(
    "SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname=CASE "+
    "WHEN c.relname='helixis_beta_mutation_limits' THEN 'helixis_beta_mutation_identity' ELSE 'helixis_beta_onboarding_identity' END) AS identity_policy "+
    "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])",
    [["helixis_beta_mutation_limits","helixis_beta_onboarding_keys"]]);
  if(betaRls.rows.length!==2||betaRls.rows.some(row=>!row.relrowsecurity||!row.relforcerowsecurity||!row.identity_policy))
    fail("MIGRATION_SCHEMA_CHECK_FAILED","Beta mutation and onboarding counters must enforce identity-specific RLS.");

  const oidcConstraint = await client.query(
    "SELECT 1 FROM pg_constraint " +
    "WHERE conrelid='public.helixis_oidc_authorization_transactions'::regclass " +
    "AND conname='helixis_oidc_transaction_representation_check' AND convalidated",
  );
  if (!oidcConstraint.rows.length) {
    fail("MIGRATION_SCHEMA_CHECK_FAILED",
      "The OIDC transaction mutually exclusive storage-format constraint is missing or unvalidated.");
  }

  return {
    ...status,
    verifiedChecks: {
      relations: requiredRelations.length,
      columns: requiredColumns.length,
      triggers: requiredTriggers.length,
      hardenedExecutorRoles: executorRoles.length,
      executorRolePrivilegesAndMemberships: true,
      oidcStorageFormatConstraint: true,
      sessionOrganizationDirectory: true,
      syntheticSubjectRls: true,
      betaMutationRls: true,
      oidcProviderRegistryRls: true,
      oidcProviderAdminAudit: true,
      sourceReceiptAuthorizationBinding: true,
      productionActivationBlock: true,
      migrationLedger: status.appliedCount,
    },
  };
}

function printStatus(target, status, command) {
  console.log("Database migration " + command);
  console.log("Target: " + target.confirmation);
  console.log("Executing role: " + target.executingRole);
  console.log("Ledger: " + (status.history.length ? "present" : "not initialized"));
  console.log("Applied: " + status.appliedCount + "/" + status.entries.length);
  console.log("Pending: " + status.pendingCount);
  for (const entry of status.entries) {
    const checksum = entry.status === "PENDING" ? " sha256:" + entry.checksum : "";
    console.log(
      entry.status.padEnd(7) + " " +
      String(entry.sequence).padStart(2, "0") + " " +
      entry.filename + checksum,
    );
  }
}

async function runCli(command) {
  if (!["status", "plan", "apply", "verify"].includes(command)) {
    console.error("Usage: npm run migrate:status | migrate:plan | migrate:apply | migrate:verify");
    process.exitCode = 2;
    return;
  }
  const connectionString = process.env.HELIXIS_MIGRATION_DATABASE_URL;
  if (!connectionString) {
    fail("MIGRATION_DATABASE_URL_REQUIRED",
      "Set HELIXIS_MIGRATION_DATABASE_URL to the explicitly selected privileged migration database.");
  }

  const { migrations } = loadMigrationManifest();
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const target = await getConnectionTarget(client);
    if (command === "apply") {
      const result = await applyMigrations(client, {
        migrations,
        confirmationTarget: process.env.HELIXIS_MIGRATION_CONFIRM_TARGET,
        confirmationApply: process.env.HELIXIS_MIGRATION_CONFIRM_APPLY,
      });
      printStatus(result.target, result, "apply");
      console.log("Applied this run: " + (result.appliedNow.join(", ") || "none"));
      return;
    }

    await acquireMigrationLock(client);
    try {
      const status = await getMigrationStatus(client, migrations);
      printStatus(target, status, command);
      if (command === "plan") {
        console.log("Plan is read-only; no migration SQL was executed.");
      }
      if (command === "verify") {
        const verification = await verifyDatabaseSchema(client, migrations);
        console.log("Schema verification: PASSED");
        console.log("Verified checks: " + JSON.stringify(verification.verifiedChecks));
      }
    } finally {
      await releaseMigrationLock(client);
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  runCli(process.argv[2]).catch((error) => {
    console.error(error.code ? error.code + ": " + error.message : error);
    process.exitCode = 1;
  });
}

module.exports = {
  ADVISORY_LOCK_NAME,
  acquireMigrationLock,
  applyMigrations,
  assertApplyConfirmation,
  getConnectionTarget,
  getMigrationStatus,
  loadMigrationManifest,
  readLedger,
  releaseMigrationLock,
  validateManifest,
  validateHistory,
  verifyDatabaseSchema,
};
