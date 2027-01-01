const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { Client } = require("pg");
const { X509Certificate } = require("node:crypto");
const {
  applyMigrations,
  getConnectionTarget,
  loadMigrationManifest,
} = require("../scripts/migrate.cjs");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;
const FIXTURE_CERTIFICATE = "services/saml-java/src/test/resources/saml/synthetic-idp-signing-cert.pem";

function quoteIdentifier(value) {
  return '"' + value.replace(/"/g, '""') + '"';
}

function connectionUrl(databaseName) {
  const url = new URL(databaseUrl);
  url.pathname = "/" + databaseName;
  return url.toString();
}

function readCertificate(pem) {
  const certificate = new X509Certificate(pem);
  return {
    // The migration check requires the END marker to be the final PEM text;
    // Java's PEM parser accepts a trailing newline, PostgreSQL's LIKE check does not.
    pem: pem.trim(),
    fingerprint: certificate.fingerprint256.replace(/:/g, "").toLowerCase(),
    notBefore: new Date(certificate.validFrom),
    notAfter: new Date(certificate.validTo),
  };
}

function createEphemeralSigningCertificate(directory, label) {
  const keyPath = path.join(directory, label + ".key.pem");
  const certificatePath = path.join(directory, label + ".cert.pem");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", keyPath,
    "-out", certificatePath,
    "-days", "365",
    "-sha256",
    "-subj", "/CN=Helixis Synthetic SAML Rollover " + label,
    "-addext", "keyUsage=critical,digitalSignature",
  ], { stdio: "ignore" });
  return readCertificate(fs.readFileSync(certificatePath, "utf8"));
}

test("SAML provider lifecycle supports versioned enabled-provider certificate overlap and fails closed after last-key revocation", {
  skip: !databaseUrl,
  timeout: 180000,
}, async () => {
  const admin = new Client({ connectionString: databaseUrl });
  const databaseName = "helixis_saml_rollover_" + process.pid + "_" + Date.now();
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "helixis-saml-rollover-"));
  let app;
  let databaseCreated = false;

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

    const tenantId = "tenant-saml-rollover";
    const issuer = "https://identity.example.test";
    const organizationCreatedAt = new Date().toISOString();
    await app.query(
      "INSERT INTO public.helixis_organizations " +
      "(tenant_id,name,organization_type,status,owner_issuer,owner_subject,created_at,updated_at) " +
      "VALUES ($1,'Synthetic SAML Rollover Organization','HOSPITAL','ACTIVE',$2," +
      "'rollover-owner',$3,$3)",
      [tenantId, issuer, organizationCreatedAt],
    );

    const firstCertificate = readCertificate(
      fs.readFileSync(FIXTURE_CERTIFICATE, "utf8"),
    );
    const secondCertificate = createEphemeralSigningCertificate(tempDirectory, "overlap-new-idp-key");

    await app.query(
      "INSERT INTO public.helixis_saml_provider_registrations (" +
      "tenant_id,provider_id,display_name,status,version,idp_entity_id,idp_sso_url," +
      "idp_sso_binding,sp_entity_id,acs_url,allow_assertion_signature," +
      "allow_response_signature,authn_requests_signed,allowed_name_id_formats," +
      "max_authentication_age_seconds" +
      ") VALUES ($1,'keycloak','Synthetic Keycloak','DISABLED',1," +
      "'https://idp.example.test/entity','https://idp.example.test/sso','HTTP-Redirect'," +
      "'https://helixis.example.test/saml'," +
      "'https://helixis.example.test/api/auth/saml/acs/tenant-saml-rollover/keycloak'," +
      "TRUE,TRUE,TRUE,ARRAY['urn:oasis:names:tc:SAML:2.0:nameid-format:persistent']::TEXT[],300)",
      [tenantId],
    );

    async function insertCertificate(certificateId, certificate) {
      await app.query(
        "INSERT INTO public.helixis_saml_provider_signing_certificates (" +
        "tenant_id,provider_id,certificate_id,certificate_pem,sha256_fingerprint," +
        "not_before,not_after,status" +
        ") VALUES ($1,'keycloak',$2,$3,$4,$5,$6,'TRUSTED')",
        [tenantId, certificateId, certificate.pem, certificate.fingerprint,
          certificate.notBefore, certificate.notAfter],
      );
    }

    async function providerState() {
      const result = await app.query(
        "SELECT version,status FROM public.helixis_saml_provider_registrations " +
        "WHERE tenant_id=$1 AND provider_id='keycloak'",
        [tenantId],
      );
      assert.equal(result.rows.length, 1);
      return result.rows[0];
    }

    async function updateProviderStatus(status) {
      await app.query(
        "UPDATE public.helixis_saml_provider_registrations " +
        "SET status=$1,version=version+1," +
        "updated_at=GREATEST(clock_timestamp(),updated_at+INTERVAL '1 microsecond') " +
        "WHERE tenant_id=$2 AND provider_id='keycloak'",
        [status, tenantId],
      );
    }

    // Initial trust enrollment while DISABLED advances version 1 -> 2.
    await insertCertificate("idp-key-2027-a", firstCertificate);
    assert.deepEqual(await providerState(), { version: "2", status: "DISABLED" });

    // Normal two-stage enablement remains enforced by the lifecycle trigger.
    await updateProviderStatus("PENDING_APPROVAL");
    await updateProviderStatus("ENABLED");
    assert.deepEqual(await providerState(), { version: "4", status: "ENABLED" });

    // A repeatable-read consumer sees one consistent provider/key-set snapshot
    // even if a certificate is added by a concurrent writer after its first read.
    const snapshot = new Client({ connectionString: connectionUrl(databaseName) });
    await snapshot.connect();
    try {
      await snapshot.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const snapshotProvider = await snapshot.query(
        "SELECT version FROM public.helixis_saml_provider_registrations " +
        "WHERE tenant_id=$1 AND provider_id='keycloak'",
        [tenantId],
      );
      assert.equal(snapshotProvider.rows[0].version, "4");

      // Install a new IdP certificate while the provider remains ENABLED. This is
      // the overlap phase: the new key is accepted while the old key remains TRUSTED.
      await insertCertificate("idp-key-rollover-b", secondCertificate);
      const snapshotCertificates = await snapshot.query(
        "SELECT certificate_id FROM public.helixis_saml_provider_signing_certificates " +
        "WHERE tenant_id=$1 AND provider_id='keycloak' " +
        "AND status IN ('TRUSTED','RETIRING') " +
        "AND not_before<=clock_timestamp() AND not_after>clock_timestamp() " +
        "ORDER BY certificate_id",
        [tenantId],
      );
      assert.deepEqual(snapshotCertificates.rows, [{certificate_id:"idp-key-2027-a"}]);
      await snapshot.query("COMMIT");
    } catch (error) {
      await snapshot.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      await snapshot.end();
    }
    assert.deepEqual(await providerState(), { version: "5", status: "ENABLED" });

    let accepted = await app.query(
      "SELECT certificate_id,status FROM public.helixis_saml_provider_signing_certificates " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' " +
      "AND status IN ('TRUSTED','RETIRING') " +
      "AND not_before<=clock_timestamp() AND not_after>clock_timestamp() " +
      "ORDER BY certificate_id",
      [tenantId],
    );
    assert.deepEqual(accepted.rows, [
      { certificate_id: "idp-key-2027-a", status: "TRUSTED" },
      { certificate_id: "idp-key-rollover-b", status: "TRUSTED" },
    ]);

    // Retiring preserves the old certificate in the accepted overlap set.
    await app.query(
      "UPDATE public.helixis_saml_provider_signing_certificates " +
      "SET status='RETIRING' " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' AND certificate_id='idp-key-2027-a'",
      [tenantId],
    );
    assert.deepEqual(await providerState(), { version: "6", status: "ENABLED" });
    accepted = await app.query(
      "SELECT certificate_id,status FROM public.helixis_saml_provider_signing_certificates " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' AND status IN ('TRUSTED','RETIRING') " +
      "AND not_before<=clock_timestamp() AND not_after>clock_timestamp() " +
      "ORDER BY certificate_id",
      [tenantId],
    );
    assert.deepEqual(accepted.rows, [
      { certificate_id: "idp-key-2027-a", status: "RETIRING" },
      { certificate_id: "idp-key-rollover-b", status: "TRUSTED" },
    ]);

    // Revocation is immediate and can also happen without disabling the provider.
    await app.query(
      "UPDATE public.helixis_saml_provider_signing_certificates " +
      "SET status='REVOKED' " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' AND certificate_id='idp-key-2027-a'",
      [tenantId],
    );
    assert.deepEqual(await providerState(), { version: "7", status: "ENABLED" });

    accepted = await app.query(
      "SELECT certificate_id FROM public.helixis_saml_provider_signing_certificates " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' AND status IN ('TRUSTED','RETIRING') " +
      "AND not_before<=clock_timestamp() AND not_after>clock_timestamp()",
      [tenantId],
    );
    assert.deepEqual(accepted.rows, [{ certificate_id: "idp-key-rollover-b" }]);

    // Revoking the last remaining key leaves the provider record ENABLED but
    // no trusted key. The Java registry/resolver must therefore fail closed.
    await app.query(
      "UPDATE public.helixis_saml_provider_signing_certificates " +
      "SET status='REVOKED' " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' AND certificate_id='idp-key-rollover-b'",
      [tenantId],
    );
    assert.deepEqual(await providerState(), { version: "8", status: "ENABLED" });
    const noTrustedKeys = await app.query(
      "SELECT count(*)::integer AS count FROM public.helixis_saml_provider_signing_certificates " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' AND status IN ('TRUSTED','RETIRING') " +
      "AND not_before<=clock_timestamp() AND not_after>clock_timestamp()",
      [tenantId],
    );
    assert.equal(noTrustedKeys.rows[0].count, 0);

    // A pending two-person enable approval cannot have its certificate set
    // changed underneath the request.
    await updateProviderStatus("DISABLED");
    await updateProviderStatus("PENDING_APPROVAL");
    const thirdCertificate = createEphemeralSigningCertificate(tempDirectory, "pending-approval-key");
    await assert.rejects(
      () => insertCertificate("pending-approval-key", thirdCertificate),
      (error) => error.code === "P0001" && /pending approval/.test(error.message),
    );
    assert.deepEqual(await providerState(), { version: "10", status: "PENDING_APPROVAL" });

    const events = await app.query(
      "SELECT event_type,provider_version FROM public.helixis_saml_provider_registration_events " +
      "WHERE tenant_id=$1 AND provider_id='keycloak' ORDER BY occurred_at,event_id",
      [tenantId],
    );
    const keySetEvents = events.rows.filter((row) => row.event_type === "CERTIFICATE_SET_UPDATED");
    assert.equal(keySetEvents.length, 5);
    assert.deepEqual(keySetEvents.map((row) => Number(row.provider_version)), [2, 5, 6, 7, 8]);
    for (const eventType of ["CERTIFICATE_ADDED", "CERTIFICATE_RETIRING", "CERTIFICATE_REVOKED"]) {
      assert.ok(events.rows.some((row) => row.event_type === eventType),
        "the append-only ledger should contain " + eventType);
    }
  } finally {
    if (app) await app.end().catch(() => {});
    await admin.query("DROP DATABASE IF EXISTS " + quoteIdentifier(databaseName) + " WITH (FORCE)")
      .catch(() => {});
    await admin.end().catch(() => {});
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});
