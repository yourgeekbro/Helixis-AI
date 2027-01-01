"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createHash, timingSafeEqual } = require("node:crypto");
const path = require("node:path");
const { Client } = require("pg");
const {
  applyMigrations,
  getConnectionTarget,
  loadMigrationManifest,
} = require("../scripts/migrate.cjs");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;
const FIXTURE_CERTIFICATE = "services/saml-java/src/test/resources/saml/synthetic-idp-signing-cert.pem";
const PROVIDER_ID = "keycloak";
const PROVIDER_VERSION = 4;
const SP_ENTITY_ID = "https://helixis.example.test/saml";
const ACS_URL = "https://helixis.example.test/api/auth/saml/acs/tenant-saml-state/keycloak";

function quoteIdentifier(value) {
  return '"' + value.replace(/"/g, '""') + '"';
}

function connectionUrl(databaseName) {
  const url = new URL(databaseUrl);
  url.pathname = "/" + databaseName;
  return url.toString();
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function readCertificate(pem) {
  const certificate = new (require("node:crypto").X509Certificate)(pem);
  return {
    pem: pem.trim(),
    fingerprint: certificate.fingerprint256.replace(/:/g, "").toLowerCase(),
    notBefore: new Date(certificate.validFrom),
    notAfter: new Date(certificate.validTo),
  };
}

// These statements deliberately mirror JdbcSamlProtocolStateStore. The
// integration test exercises the database contract with the same role shape.
const CREATE_TRANSACTION_SQL =
  "INSERT INTO public.helixis_saml_authentication_transactions (" +
  "state_digest,tenant_id,provider_id,provider_version,request_id,sp_entity_id," +
  "acs_url,browser_correlation_digest,created_at,expires_at" +
  ") SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10 WHERE EXISTS (" +
  "SELECT 1 FROM public.helixis_saml_provider_registrations p " +
  "WHERE p.tenant_id=$11 AND p.provider_id=$12 AND p.version=$13 AND p.status='ENABLED')";

const FIND_TRANSACTION_SQL =
  "SELECT state_digest,tenant_id,provider_id,provider_version,request_id,sp_entity_id," +
  "acs_url,browser_correlation_digest,created_at,expires_at " +
  "FROM public.helixis_saml_authentication_transactions " +
  "WHERE state_digest=$1 AND tenant_id=$2 AND provider_id=$3 AND provider_version=$4 " +
  "AND browser_correlation_digest=$5 AND expires_at>clock_timestamp() " +
  "AND EXISTS (SELECT 1 FROM public.helixis_saml_provider_registrations p " +
  "WHERE p.tenant_id=$6 AND p.provider_id=$7 AND p.version=$8 AND p.status='ENABLED')";

const DELETE_TRANSACTION_SQL =
  "DELETE FROM public.helixis_saml_authentication_transactions " +
  "WHERE state_digest=$1 AND tenant_id=$2 AND provider_id=$3 AND provider_version=$4 " +
  "AND browser_correlation_digest=$5 AND expires_at>clock_timestamp() " +
  "AND EXISTS (SELECT 1 FROM public.helixis_saml_provider_registrations p " +
  "WHERE p.tenant_id=$6 AND p.provider_id=$7 AND p.version=$8 AND p.status='ENABLED') " +
  "RETURNING state_digest,tenant_id,provider_id,provider_version,request_id,sp_entity_id," +
  "acs_url,browser_correlation_digest,created_at,expires_at";

const INSERT_REPLAY_SQL =
  "INSERT INTO public.helixis_saml_replay_identifiers (" +
  "tenant_id,provider_id,provider_version,identifier_type,identifier_digest,created_at,expires_at" +
  ") VALUES ($1,$2,$3,$4,$5,statement_timestamp(),statement_timestamp()+INTERVAL '48 hours') " +
  "ON CONFLICT DO NOTHING";

const CREATE_HANDOFF_SQL =
  "INSERT INTO public.helixis_saml_identity_handoffs (" +
  "handoff_code_digest,tenant_id,provider_id,provider_version,authn_request_id,sp_entity_id," +
  "acs_url,browser_correlation_digest,encryption_key_id,wrapped_data_key,encryption_nonce," +
  "encryption_auth_tag,encrypted_identity,created_at,expires_at" +
  ") SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15 WHERE EXISTS (" +
  "SELECT 1 FROM public.helixis_saml_provider_registrations p " +
  "WHERE p.tenant_id=$16 AND p.provider_id=$17 AND p.version=$18 AND p.status='ENABLED')";

const FIND_HANDOFF_SQL =
  "SELECT h.handoff_code_digest,h.tenant_id,h.provider_id,h.provider_version,h.authn_request_id," +
  "h.sp_entity_id,h.acs_url,h.browser_correlation_digest,h.encryption_key_id,h.wrapped_data_key," +
  "h.encryption_nonce,h.encryption_auth_tag,h.encrypted_identity,h.created_at,h.expires_at " +
  "FROM public.helixis_saml_identity_handoffs h " +
  "WHERE h.handoff_code_digest=$1 AND h.tenant_id=$2 AND h.provider_id=$3 " +
  "AND h.provider_version=$4 AND h.expires_at>clock_timestamp() " +
  "AND EXISTS (SELECT 1 FROM public.helixis_saml_provider_registrations p " +
  "WHERE p.tenant_id=$5 AND p.provider_id=$6 AND p.version=$7 AND p.status='ENABLED')";

const DELETE_HANDOFF_SQL =
  "DELETE FROM public.helixis_saml_identity_handoffs " +
  "WHERE handoff_code_digest=$1 AND tenant_id=$2 AND provider_id=$3 " +
  "AND provider_version=$4 AND expires_at>clock_timestamp() " +
  "AND EXISTS (SELECT 1 FROM public.helixis_saml_provider_registrations p " +
  "WHERE p.tenant_id=$5 AND p.provider_id=$6 AND p.version=$7 AND p.status='ENABLED')";

test("SAML protocol state is tenant-isolated, least-privileged, atomic under replay and concurrent consume, and one-time for handoffs", {
  skip: !databaseUrl,
  timeout: 180000,
}, async () => {
  const admin = new Client({ connectionString: databaseUrl });
  const databaseName = "helixis_saml_state_" + process.pid + "_" + Date.now();
  const roleName = "helixis_saml_state_test_" + process.pid;
  const tenantId = "tenant-saml-state";
  const issuer = "https://identity.example.test";
  const providerId = PROVIDER_ID;
  let app;
  let state;
  let competitor;
  let databaseCreated = false;
  let roleCreated = false;

  try {
    await admin.connect();
    await admin.query("CREATE DATABASE " + quoteIdentifier(databaseName));
    databaseCreated = true;

    app = new Client({ connectionString: connectionUrl(databaseName) });
    await app.connect();

    const target = await getConnectionTarget(app);
    const { migrations } = loadMigrationManifest();
    const applied = await applyMigrations(app, {
      migrations,
      confirmationTarget: target.confirmation,
      confirmationApply: "YES",
    });
    assert.equal(applied.pendingCount, 0);
    assert.equal(applied.appliedCount, migrations.length);
    assert.equal(applied.entries.at(-1).filename, migrations.at(-1).filename);
    assert.ok(applied.entries.some(entry => entry.filename === "0035_saml_enabled_provider_key_rollover.sql" && entry.status === "APPLIED"));

    await app.query(
      "INSERT INTO public.helixis_organizations " +
      "(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) " +
      "VALUES ($1,'Synthetic SAML State Organization','HOSPITAL','ACTIVE',$2,'state-owner',$3,$3)",
      [tenantId, issuer, new Date().toISOString()],
    );

    const certificate = readCertificate(fs.readFileSync(FIXTURE_CERTIFICATE, "utf8"));
    await app.query(
      "INSERT INTO public.helixis_saml_provider_registrations (" +
      "tenant_id,provider_id,display_name,status,version,idp_entity_id,idp_sso_url," +
      "idp_sso_binding,sp_entity_id,acs_url,allow_assertion_signature," +
      "allow_response_signature,authn_requests_signed,allowed_name_id_formats," +
      "max_authentication_age_seconds" +
      ") VALUES ($1,'keycloak','Synthetic Keycloak','DISABLED',1," +
      "'https://idp.example.test/entity','https://idp.example.test/sso','HTTP-Redirect'," +
      "'https://helixis.example.test/saml'," +
      "'https://helixis.example.test/api/auth/saml/acs/tenant-saml-state/keycloak'," +
      "TRUE,TRUE,TRUE,ARRAY['urn:oasis:names:tc:SAML:2.0:nameid-format:persistent']::TEXT[],300)",
      [tenantId],
    );
    await app.query(
      "INSERT INTO public.helixis_saml_provider_signing_certificates (" +
      "tenant_id,provider_id,certificate_id,certificate_pem,sha256_fingerprint," +
      "not_before,not_after,status" +
      ") VALUES ($1,'keycloak','idp-key-state',$2,$3,$4,$5,'TRUSTED')",
      [tenantId, certificate.pem, certificate.fingerprint, certificate.notBefore, certificate.notAfter],
    );

    async function updateProviderStatus(status) {
      await app.query(
        "UPDATE public.helixis_saml_provider_registrations " +
        "SET status=$1,version=version+1," +
        "updated_at=GREATEST(clock_timestamp(),updated_at+INTERVAL '1 microsecond') " +
        "WHERE tenant_id=$2 AND provider_id='keycloak'",
        [status, tenantId],
      );
    }

    await updateProviderStatus("PENDING_APPROVAL");
    await updateProviderStatus("ENABLED");
    const providerState = await app.query(
      "SELECT version,status FROM public.helixis_saml_provider_registrations " +
      "WHERE tenant_id=$1 AND provider_id='keycloak'",
      [tenantId],
    );
    assert.deepEqual(providerState.rows, [{ version: String(PROVIDER_VERSION), status: "ENABLED" }]);

    // The state adapter's provider check needs only these four fields. Granting
    // table-wide SELECT, certificate reads, or administration access is broader.
    await admin.query(
      "CREATE ROLE " + quoteIdentifier(roleName) +
      " NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS",
    );
    roleCreated = true;
    await app.query("GRANT USAGE ON SCHEMA public TO " + quoteIdentifier(roleName));
    await app.query(
      "GRANT SELECT,INSERT,DELETE ON TABLE public.helixis_saml_authentication_transactions TO " +
      quoteIdentifier(roleName),
    );
    await app.query(
      "GRANT INSERT ON TABLE public.helixis_saml_replay_identifiers TO " +
      quoteIdentifier(roleName),
    );
    await app.query(
      "GRANT SELECT,INSERT,DELETE ON TABLE public.helixis_saml_identity_handoffs TO " +
      quoteIdentifier(roleName),
    );
    await app.query(
      "GRANT SELECT (tenant_id,provider_id,version,status) " +
      "ON TABLE public.helixis_saml_provider_registrations TO " + quoteIdentifier(roleName),
    );

    const roleState = await admin.query(
      "SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls " +
      "FROM pg_roles WHERE rolname=$1",
      [roleName],
    );
    assert.deepEqual(roleState.rows, [{
      rolcanlogin: false,
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolbypassrls: false,
    }]);

    const privilegeState = await app.query(
      "SELECT " +
      "has_column_privilege($1,'public.helixis_saml_provider_registrations','tenant_id','SELECT') AS provider_tenant, " +
      "has_column_privilege($1,'public.helixis_saml_provider_registrations','provider_id','SELECT') AS provider_id, " +
      "has_column_privilege($1,'public.helixis_saml_provider_registrations','version','SELECT') AS provider_version, " +
      "has_column_privilege($1,'public.helixis_saml_provider_registrations','status','SELECT') AS provider_status, " +
      "has_column_privilege($1,'public.helixis_saml_provider_registrations','idp_entity_id','SELECT') AS provider_config, " +
      "has_table_privilege($1,'public.helixis_saml_provider_signing_certificates','SELECT') AS certificate_read, " +
      "has_table_privilege($1,'public.helixis_saml_provider_registrations','UPDATE') AS provider_write, " +
      "has_table_privilege($1,'public.helixis_saml_replay_identifiers','INSERT') AS replay_insert, " +
      "has_table_privilege($1,'public.helixis_saml_replay_identifiers','SELECT') AS replay_read, " +
      "has_column_privilege($1,'public.helixis_saml_replay_identifiers','identifier_type','SELECT') AS replay_type_read, " +
      "has_column_privilege($1,'public.helixis_saml_replay_identifiers','identifier_digest','SELECT') AS replay_digest_read, " +
      "has_table_privilege($1,'public.helixis_saml_replay_identifiers','DELETE') AS replay_delete",
      [roleName],
    );
    assert.deepEqual(privilegeState.rows, [{
      provider_tenant: true,
      provider_id: true,
      provider_version: true,
      provider_status: true,
      provider_config: false,
      certificate_read: false,
      provider_write: false,
      replay_insert: true,
      replay_read: false,
      replay_type_read: false,
      replay_digest_read: false,
      replay_delete: false,
    }]);

    state = new Client({ connectionString: connectionUrl(databaseName) });
    await state.connect();
    await state.query("SET ROLE " + quoteIdentifier(roleName));

    competitor = new Client({ connectionString: connectionUrl(databaseName) });
    await competitor.connect();
    await competitor.query("SET ROLE " + quoteIdentifier(roleName));

    async function inStateTransaction(client, tenantContext, operation) {
      await client.query("BEGIN");
      try {
        await client.query(
          "SELECT set_config('helixis.tenant_id',$1,true)",
          [tenantContext],
        );
        const value = await operation();
        await client.query("COMMIT");
        return value;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    }

    function newTransaction(label) {
      const createdAt = new Date();
      return {
        stateDigest: sha256("state:" + label + ":" + createdAt.getTime()),
        tenantId,
        providerId,
        providerVersion: PROVIDER_VERSION,
        requestId: "_saml-" + label + "-" + createdAt.getTime(),
        spEntityId: SP_ENTITY_ID,
        acsUrl: ACS_URL,
        browserCorrelationDigest: sha256("browser:" + label),
        createdAt,
        expiresAt: new Date(createdAt.getTime() + 5 * 60 * 1000),
      };
    }

    async function createTransaction(client, transaction, tenantContext) {
      return inStateTransaction(client, tenantContext || transaction.tenantId, async () => {
        const result = await client.query(CREATE_TRANSACTION_SQL, [
          transaction.stateDigest,
          transaction.tenantId,
          transaction.providerId,
          transaction.providerVersion,
          transaction.requestId,
          transaction.spEntityId,
          transaction.acsUrl,
          transaction.browserCorrelationDigest,
          transaction.createdAt,
          transaction.expiresAt,
          transaction.tenantId,
          transaction.providerId,
          transaction.providerVersion,
        ]);
        return result.rowCount;
      });
    }

    async function findTransaction(client, transaction, tenantContext, queryTenant, version) {
      return inStateTransaction(client, tenantContext || transaction.tenantId, async () => {
        const result = await client.query(FIND_TRANSACTION_SQL, [
          transaction.stateDigest,
          queryTenant || transaction.tenantId,
          transaction.providerId,
          version || transaction.providerVersion,
          transaction.browserCorrelationDigest,
          queryTenant || transaction.tenantId,
          transaction.providerId,
          version || transaction.providerVersion,
        ]);
        return result.rows;
      });
    }

    async function consumeTransaction(client, transaction, responseDigest, assertionDigest) {
      return inStateTransaction(client, transaction.tenantId, async () => {
        const deleted = await client.query(DELETE_TRANSACTION_SQL, [
          transaction.stateDigest,
          transaction.tenantId,
          transaction.providerId,
          transaction.providerVersion,
          transaction.browserCorrelationDigest,
          transaction.tenantId,
          transaction.providerId,
          transaction.providerVersion,
        ]);
        if (deleted.rowCount !== 1) return null;

        for (const [type, digest] of [
          ["RESPONSE", responseDigest],
          ["ASSERTION", assertionDigest],
        ]) {
          const inserted = await client.query(INSERT_REPLAY_SQL, [
            transaction.tenantId,
            transaction.providerId,
            transaction.providerVersion,
            type,
            digest,
          ]);
          if (inserted.rowCount !== 1) {
            throw new Error("SAML replay identifier has already been consumed");
          }
        }
        return deleted.rows[0];
      });
    }

    async function replayCount(type, digest) {
      const result = await app.query(
        "SELECT count(*)::integer AS count FROM public.helixis_saml_replay_identifiers " +
        "WHERE identifier_type=$1 AND identifier_digest=$2",
        [type, digest],
      );
      return result.rows[0].count;
    }

    // A state role with its narrow lifecycle-column grant can create and find
    // transactions. The forced RLS policy still hides rows outside its tenant.
    const first = newTransaction("first");
    assert.equal(await createTransaction(state, first), 1);
    assert.equal((await findTransaction(state, first)).length, 1);

    const crossTenantRead = await findTransaction(
      state, first, tenantId + "-other", tenantId, PROVIDER_VERSION,
    );
    assert.equal(crossTenantRead.length, 0);
    assert.equal(await createTransaction(state, first, tenantId + "-other"), 0);

    // A validated response consumes the request and both replay identifiers
    // atomically. A duplicate Response ID rolls the DELETE back.
    const responseOne = sha256("response-one");
    const assertionOne = sha256("assertion-one");
    assert.ok(await consumeTransaction(state, first, responseOne, assertionOne));
    assert.equal(await replayCount("RESPONSE", responseOne), 1);
    assert.equal(await replayCount("ASSERTION", assertionOne), 1);
    assert.equal((await findTransaction(state, first)).length, 0);

    const duplicateResponseTx = newTransaction("duplicate-response");
    assert.equal(await createTransaction(state, duplicateResponseTx), 1);
    const duplicateResponseAssertion = sha256("assertion-duplicate-response");
    await assert.rejects(
      () => consumeTransaction(state, duplicateResponseTx, responseOne, duplicateResponseAssertion),
      /already been consumed/,
    );
    assert.equal((await findTransaction(state, duplicateResponseTx)).length, 1);
    assert.equal(await replayCount("ASSERTION", duplicateResponseAssertion), 0);

    // A duplicate Assertion ID must also roll back the preceding Response ID
    // insert and restore the outstanding request.
    const duplicateAssertionTx = newTransaction("duplicate-assertion");
    assert.equal(await createTransaction(state, duplicateAssertionTx), 1);
    const responseRolledBack = sha256("response-rolled-back");
    await assert.rejects(
      () => consumeTransaction(state, duplicateAssertionTx, responseRolledBack, assertionOne),
      /already been consumed/,
    );
    assert.equal((await findTransaction(state, duplicateAssertionTx)).length, 1);
    assert.equal(await replayCount("RESPONSE", responseRolledBack), 0);

    // Two service instances race on the same request. PostgreSQL row locking
    // permits exactly one DELETE .. RETURNING consumer to win.
    const raceTx = newTransaction("concurrent-consume");
    assert.equal(await createTransaction(state, raceTx), 1);
    let stateTransactionOpen = false;
    let competitorTransactionOpen = false;
    try {
      await state.query("BEGIN");
      stateTransactionOpen = true;
      await state.query("SELECT set_config('helixis.tenant_id',$1,true)", [tenantId]);
      const deletedByFirst = await state.query(DELETE_TRANSACTION_SQL, [
        raceTx.stateDigest, tenantId, providerId, PROVIDER_VERSION,
        raceTx.browserCorrelationDigest, tenantId, providerId, PROVIDER_VERSION,
      ]);
      assert.equal(deletedByFirst.rowCount, 1);

      await competitor.query("BEGIN");
      competitorTransactionOpen = true;
      await competitor.query("SELECT set_config('helixis.tenant_id',$1,true)", [tenantId]);
      const pid = await competitor.query("SELECT pg_backend_pid() AS pid");
      const waitingDelete = competitor.query(DELETE_TRANSACTION_SQL, [
        raceTx.stateDigest, tenantId, providerId, PROVIDER_VERSION,
        raceTx.browserCorrelationDigest, tenantId, providerId, PROVIDER_VERSION,
      ]);

      let blockedOnRowLock = false;
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const activity = await admin.query(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",
          [pid.rows[0].pid],
        );
        if (activity.rows[0]?.wait_event_type === "Lock") {
          blockedOnRowLock = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(blockedOnRowLock, true, "second consumer should wait on the first transaction's row lock");

      const raceResponse = sha256("race-response");
      const raceAssertion = sha256("race-assertion");
      for (const [type, digest] of [["RESPONSE", raceResponse], ["ASSERTION", raceAssertion]]) {
        const inserted = await state.query(INSERT_REPLAY_SQL, [
          tenantId, providerId, PROVIDER_VERSION, type, digest,
        ]);
        assert.equal(inserted.rowCount, 1);
      }
      await state.query("COMMIT");
      stateTransactionOpen = false;

      const deletedBySecond = await waitingDelete;
      assert.equal(deletedBySecond.rowCount, 0);
      await competitor.query("COMMIT");
      competitorTransactionOpen = false;
      assert.equal((await findTransaction(state, raceTx)).length, 0);
    } finally {
      if (stateTransactionOpen) await state.query("ROLLBACK").catch(() => {});
      if (competitorTransactionOpen) await competitor.query("ROLLBACK").catch(() => {});
    }

    // Handoffs require a matching browser-correlation digest and are consumed
    // exactly once. A wrong browser binding does not burn the handoff.
    const handoffDigest = sha256("opaque-handoff-code");
    const handoffBrowserDigest = sha256("handoff-browser");
    const handoffCreatedAt = new Date();
    const handoffExpiresAt = new Date(handoffCreatedAt.getTime() + 60 * 1000);
    const handoffInserted = await inStateTransaction(state, tenantId, () =>
      state.query(CREATE_HANDOFF_SQL, [
        handoffDigest,
        tenantId,
        providerId,
        PROVIDER_VERSION,
        "_saml-handoff-request",
        SP_ENTITY_ID,
        ACS_URL,
        handoffBrowserDigest,
        "test-data-key",
        Buffer.alloc(32, 1),
        Buffer.alloc(12, 2),
        Buffer.alloc(16, 3),
        Buffer.alloc(32, 4),
        handoffCreatedAt,
        handoffExpiresAt,
        tenantId,
        providerId,
        PROVIDER_VERSION,
      ]),
    );
    assert.equal(handoffInserted.rowCount, 1);

    async function consumeHandoff(browserDigest) {
      return inStateTransaction(state, tenantId, async () => {
        await state.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [handoffDigest],
        );
        const matches = await state.query(FIND_HANDOFF_SQL, [
          handoffDigest, tenantId, providerId, PROVIDER_VERSION,
          tenantId, providerId, PROVIDER_VERSION,
        ]);
        if (!matches.rows.length) return null;

        const expected = Buffer.from(browserDigest, "ascii");
        const actual = Buffer.from(matches.rows[0].browser_correlation_digest, "ascii");
        if (!timingSafeEqual(actual, expected)) return null;

        const deleted = await state.query(DELETE_HANDOFF_SQL, [
          handoffDigest, tenantId, providerId, PROVIDER_VERSION,
          tenantId, providerId, PROVIDER_VERSION,
        ]);
        return deleted.rowCount === 1 ? matches.rows[0] : null;
      });
    }

    assert.equal(await consumeHandoff(sha256("wrong-browser")), null);
    assert.ok(await consumeHandoff(handoffBrowserDigest));
    assert.equal(await consumeHandoff(handoffBrowserDigest), null);

    // A provider version/status change invalidates outstanding transactions.
    const staleTx = newTransaction("provider-version-stale");
    assert.equal(await createTransaction(state, staleTx), 1);
    await updateProviderStatus("DISABLED");
    assert.equal((await findTransaction(state, staleTx)).length, 0);
    assert.equal(await consumeTransaction(
      state, staleTx, sha256("stale-response"), sha256("stale-assertion"),
    ), null);
    assert.equal(await createTransaction(state, newTransaction("provider-disabled")), 0);

    const staleRow = await app.query(
      "SELECT count(*)::integer AS count FROM public.helixis_saml_authentication_transactions " +
      "WHERE state_digest=$1",
      [staleTx.stateDigest],
    );
    assert.equal(staleRow.rows[0].count, 1);
  } finally {
    if (competitor) await competitor.end().catch(() => {});
    if (state) await state.end().catch(() => {});
    if (app) await app.end().catch(() => {});
    if (databaseCreated) {
      await admin.query("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)")
        .catch(() => {});
    }
    if (roleCreated) {
      await admin.query("DROP ROLE IF EXISTS " + quoteIdentifier(roleName)).catch(() => {});
    }
    await admin.end().catch(() => {});
  }
});
